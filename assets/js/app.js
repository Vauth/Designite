
    'use strict';
    /* ============================================================
       STATE & DATA
       Three real GLB garments (user-supplied Sketchfab exports).
       - hoodie.glb: loader transform already lands Y-up, front +Z.
       - tshirt.glb: the Sketchfab wrapper nodes carry rotations that
         tilt the shirt; its raw geometry is Y-up with front +Z, so
         those two wrapper nodes are reset to identity after load.
       - sweatshirts.glb: raw geometry is Z-up (height runs along Z),
         so the .fbx wrapper's rotation is load-bearing — it is what
         turns the garment Y-up — and nothing is stripped. Front +Z
         (the small neck-label mesh sits on the back, -Z).

       PRINT MODEL
       A print is anchored to a real surface point + normal in
       garment space (found by raycasting a picking proxy of the
       garment), never to an XY heightfield — so it can sit on any
       cloth the user can point at: chest, back, sleeves, hood,
       sides, hem. The artwork itself is garment geometry clipped
       against a box centered on that anchor (three.js DecalGeometry
       technique): the box is deep enough to contain the cloth where
       it curves away from the anchor, so the art WRAPS the fabric
       instead of being sliced by it. These models are closed
       shells — every panel has an outer and an inner wall — so two
       further guards keep the print on the anchor's own sheet: the
       box's depth budget can never reach the opposite panel, and a
       front-most-surface test rejects any triangle that has other
       cloth lying in front of it. A front print appears on the
       front only, a back print on the back only — complete, with
       nothing bleeding through or tearing.
    ============================================================ */
    var GARMENTS = {
      hoodie: { name: 'Pullover Hoodie', sub: 'Hooded pullover', url: 'assets/models/hoodie_0_ukm7.glb', strip: [] },
      tee:    { name: 'Classic T-Shirt', sub: 'Short-sleeve crew', url: 'assets/models/t_shirt.glb', strip: ['Sketchfab_model', 'GLTF_SceneRootNode'] },
      sweatshirt: { name: 'Sweatshirt', sub: 'Crew-neck fleece', url: 'assets/models/sweatshirts.glb', strip: [] }
    };
    var COLORS = [
      { name: 'Jet Black',    hex: '#17181c' }, { name: 'Pure White',  hex: '#f4f4f2' },
      { name: 'Heather Grey', hex: '#9aa0a6' }, { name: 'Navy',        hex: '#1f2c4e' },
      { name: 'Forest',       hex: '#274435' }, { name: 'Burgundy',    hex: '#5e1f27' },
      { name: 'Sand',         hex: '#d8c49a' }, { name: 'Sky',         hex: '#7fa8c9' },
      { name: 'Coral',        hex: '#e2603f' }, { name: 'Olive',       hex: '#5c6136' },
      { name: 'Charcoal',     hex: '#3a3d42' }, { name: 'Blush',       hex: '#dfa7ae' }
    ];

    var state = {
      garment: 'hoodie',
      color: COLORS[0],
      layers: [],        // {id,name,source,thumb,tex,aspect,side,pos,nrm,size,rot,opacity,flip,visible,mat,_proj,_projInv}
      selectedId: null,
      autoSpin: false
    };
    var layerSeq = 0;

    function $(id) { return document.getElementById(id); }
    var toastTimer = null;
    function toast(msg) {
      var t = $('toast'); t.textContent = msg; t.classList.add('show');
      clearTimeout(toastTimer);
      // Long messages need longer on screen than short ones.
      toastTimer = setTimeout(function () { t.classList.remove('show'); }, Math.max(2600, Math.min(5200, 1600 + msg.length * 40)));
    }
    var errTimer = null;
    function showError(msg, sticky) {
      var b = $('errbox'); b.style.display = 'block'; b.textContent = msg;
      clearTimeout(errTimer);
      // Load failures stay up until dismissed (click) or a garment loads:
      // hiding the only explanation after 7s left nothing but a card flipping back.
      if (!sticky) errTimer = setTimeout(function () { b.style.display = 'none'; }, 7000);
    }
    $('errbox').addEventListener('click', function () { $('errbox').style.display = 'none'; });
    $('errbox').title = 'Click to dismiss';
    function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
    // Print names come from user filenames and are injected into HTML: escape all five markup-significant characters, every time.
    function escHtml(s) {
      return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    /* ============================================================
       DECAL PROJECTION
       The garment's own triangles are clipped against an oriented
       box placed on the cloth surface; the clipped patch gets UVs
       from the box — real geometry that follows curves and folds.
       Three details make it wrap instead of slice — and keep it
       on its own side of the garment:
       - the box reaches a capped distance behind the anchor
         (proportional to the print size, never enough to touch
         the opposite panel of these closed-shell models), so
         cloth curving away from the anchor stays inside the box;
       - a triangle is skipped only when ALL of its normals face
         away from the print direction, so folds and curved rims
         keep their share of the art instead of tearing;
       - a sheet guard keeps only triangles lying on the front
         sheet of cloth along the print's axis, so the print can
         never bleed onto the opposite panel's inner wall — which
         faces the projector and would pass the facing test. The
         guard is a heightfield: pass 1 records the front sheet's
         TRUE height at each cell of a grid over the print rect
         (the surface's own height at that XY, not a neighborhood
         maximum — a max is inflated by slope and triangle size,
         which used to reject the print's own cloth on curves and
         leave holes in large prints on the chest, shoulders and
         sides), and pass 2 keeps a triangle only if its height
         matches that sheet at its own XY.
       Output vertices are lifted a hair along their normals so the
       print never z-fights the cloth.
    ============================================================ */
    function clipPolyPlane(poly, axis, limit, sign) {
      // keep the half-space where sign * coord <= limit; interpolate crossings
      if (!poly.length) return poly;
      var out = [];
      function val(p) { return sign * (axis === 0 ? p.x : axis === 1 ? p.y : p.z); }
      for (var i = 0; i < poly.length; i++) {
        var cur = poly[i], nxt = poly[(i + 1) % poly.length];
        var vc = val(cur), vn = val(nxt);
        if (vc <= limit) out.push(cur);
        if ((vc <= limit) !== (vn <= limit)) {
          var t = (limit - vc) / (vn - vc);
          out.push({
            x: cur.x + (nxt.x - cur.x) * t, y: cur.y + (nxt.y - cur.y) * t, z: cur.z + (nxt.z - cur.z) * t,
            nx: cur.nx + (nxt.nx - cur.nx) * t, ny: cur.ny + (nxt.ny - cur.ny) * t, nz: cur.nz + (nxt.nz - cur.nz) * t
          });
        }
      }
      return out;
    }
    var decalStamp = 0;
    function buildDecalGeometry(region, projector, w, h, d, flip) {
      var hw = w / 2, hh = h / 2, hd = d / 2;
      var inv = new THREE.Matrix4().copy(projector).invert();
      var ie = inv.elements, pe = projector.elements;
      var pos = [], nor = [], uv = [];
      // Candidate triangles: 3D buckets overlapped by the box's own AABB,
      // so a chest print never pulls in the back panel or the folds.
      var c = new THREE.Vector3();
      var bx0 = Infinity, by0 = Infinity, bz0 = Infinity, bx1 = -Infinity, by1 = -Infinity, bz1 = -Infinity;
      [-1, 1].forEach(function (sx) { [-1, 1].forEach(function (sy) { [-1, 1].forEach(function (sz) {
        c.set(sx * hw, sy * hh, sz * hd).applyMatrix4(projector);
        if (c.x < bx0) bx0 = c.x; if (c.x > bx1) bx1 = c.x;
        if (c.y < by0) by0 = c.y; if (c.y > by1) by1 = c.y;
        if (c.z < bz0) bz0 = c.z; if (c.z > bz1) bz1 = c.z;
      }); }); });
      var cand = regionGather(region, bx0 - 0.04, by0 - 0.04, bz0 - 0.04, bx1 + 0.04, by1 + 0.04, bz1 + 0.04);
      var soupPos = region.pos, soupNor = region.nor;
      // SHEET FLOOD-FILL: the anchor's own sheet, traced over the
      // soup's adjacency. The heightfield guard below can only tell
      // "behind the front sheet at this XY" — it cannot tell the
      // print's own cloth (a fold, or the torso's side where a sleeve
      // overhangs it) from a genuinely different sheet (the inner
      // wall, the opposite panel). The flood-fill can, with two
      // guards: it walks only across edges where the surface turns
      // gently, only onto triangles facing the anchor's hemisphere
      // (so it stops at the side seam instead of walking around it
      // onto the opposite panel), and only onto the OUTER wall
      // (a triangle whose normal points away from the garment's
      // centre — so it cannot cross a fold or hem edge onto the
      // inner wall, whose normals point back toward the centre).
      // Triangles it reaches skip the guard (they still face the
      // facing test and the box).
      var sheet = null;
      if (region.adj) {
        var ax = pe[12], ay = pe[13], az = pe[14]; // projector origin = anchor
        var anx = pe[8], any = pe[9], anz = pe[10]; // projector z = anchor normal
        var candMark = new Uint8Array(region.triCount);
        for (var ci0 = 0; ci0 < cand.length; ci0++) candMark[cand[ci0]] = 1;
        // Seed: the candidate nearest the anchor whose normal faces
        // the projector (the outer wall under the anchor).
        var seed = -1, seedD = Infinity;
        for (var ci1 = 0; ci1 < cand.length; ci1++) {
          var t0 = cand[ci1], o0 = t0 * 9;
          var cnx = (soupNor[o0] + soupNor[o0 + 3] + soupNor[o0 + 6]) / 3;
          var cny = (soupNor[o0 + 1] + soupNor[o0 + 4] + soupNor[o0 + 7]) / 3;
          var cnz = (soupNor[o0 + 2] + soupNor[o0 + 5] + soupNor[o0 + 8]) / 3;
          if (cnx * anx + cny * any + cnz * anz < 0.5) continue;
          var dcx = (soupPos[o0] + soupPos[o0 + 3] + soupPos[o0 + 6]) / 3 - ax;
          var dcy = (soupPos[o0 + 1] + soupPos[o0 + 4] + soupPos[o0 + 7]) / 3 - ay;
          var dcz = (soupPos[o0 + 2] + soupPos[o0 + 5] + soupPos[o0 + 8]) / 3 - az;
          // The seed must be outer wall, not the inner wall showing
          // through a gap: its normal must point away from the
          // garment's centre (see the outward test below).
          var ocx = (soupPos[o0] + soupPos[o0 + 3] + soupPos[o0 + 6]) / 3 - region.center[0];
          var ocy = (soupPos[o0 + 1] + soupPos[o0 + 4] + soupPos[o0 + 7]) / 3 - region.center[1];
          var ocz = (soupPos[o0 + 2] + soupPos[o0 + 5] + soupPos[o0 + 8]) / 3 - region.center[2];
          if (cnx * ocx + cny * ocy + cnz * ocz <= 0) continue;
          var dd = dcx * dcx + dcy * dcy + dcz * dcz;
          if (dd < seedD) { seedD = dd; seed = t0; }
        }
        if (seed >= 0) {
          sheet = new Uint8Array(region.triCount);
          var stack = [seed];
          sheet[seed] = 1;
          while (stack.length) {
            var cur = stack.pop();
            var oc = cur * 9;
            var nx0 = (soupNor[oc] + soupNor[oc + 3] + soupNor[oc + 6]) / 3;
            var ny0 = (soupNor[oc + 1] + soupNor[oc + 4] + soupNor[oc + 7]) / 3;
            var nz0 = (soupNor[oc + 2] + soupNor[oc + 5] + soupNor[oc + 8]) / 3;
            for (var ni = region.adjOff[cur]; ni < region.adjOff[cur + 1]; ni++) {
              var nb = region.adj[ni];
              if (!candMark[nb] || sheet[nb]) continue;
              var on = nb * 9;
              var nx1 = (soupNor[on] + soupNor[on + 3] + soupNor[on + 6]) / 3;
              var ny1 = (soupNor[on + 1] + soupNor[on + 4] + soupNor[on + 7]) / 3;
              var nz1 = (soupNor[on + 2] + soupNor[on + 5] + soupNor[on + 8]) / 3;
              // Gentle turn only: a crease (seam, hem fold, the edge
              // of a pocket) stops the sheet here.
              if (nx0 * nx1 + ny0 * ny1 + nz0 * nz1 < 0.5) continue;
              // And the sheet never turns onto a surface facing away
              // from the anchor: the garment is a closed tube, so the
              // flood-fill would otherwise walk around the side seam
              // and onto the opposite panel (its outer wall, and its
              // inner wall through the seam) and whitelist it. The
              // anchor's own cloth — front panel, side, folds — all
              // face the anchor's hemisphere; the opposite panel does
              // not. Anything beyond this limit still faces the guard,
              // so a side print still wraps onto the front and back
              // through the guard where it is the front sheet there.
              if (nx1 * anx + ny1 * any + nz1 * anz <= 0) continue;
              // And it never leaves the OUTER wall: the fill can walk
              // around a fold or hem edge onto the inner wall, whose
              // normals face the anchor (so the test above does not
              // stop it). A triangle is on the outer wall when its
              // normal points away from the garment's centre; the
              // inner wall's normal points back toward it.
              var ncx = (soupPos[on] + soupPos[on + 3] + soupPos[on + 6]) / 3 - region.center[0];
              var ncy = (soupPos[on + 1] + soupPos[on + 4] + soupPos[on + 7]) / 3 - region.center[1];
              var ncz = (soupPos[on + 2] + soupPos[on + 5] + soupPos[on + 8]) / 3 - region.center[2];
              if (nx1 * ncx + ny1 * ncy + nz1 * ncz <= 0) continue;
              sheet[nb] = 1;
              stack.push(nb);
            }
          }
        }
      }
      // Projector-space vertex + normal, filled by flat matrix math (no
      // per-vertex object allocation — this loop runs on every drag frame).
      var lx = [0, 0, 0], ly = [0, 0, 0], lz = [0, 0, 0];
      var nx = [0, 0, 0], ny = [0, 0, 0], nz = [0, 0, 0];
      // One output vertex: normal rotated back to garment space (the
      // projector basis is a pure rotation), position lifted along
      // it so the print never z-fights the cloth. The lift is
      // 0.0045, not a nominal hair: the decimated soup the print is
      // built from sits up to ~0.0035 inside the true surface on
      // smooth cloth (and deeper at the sharpest hood creases), and
      // wherever the lift fell short the real fabric poked through
      // the artwork as speckle.
      function emitVert(px, py, pz, qx, qy, qz) {
        var wnx = pe[0] * qx + pe[4] * qy + pe[8] * qz;
        var wny = pe[1] * qx + pe[5] * qy + pe[9] * qz;
        var wnz = pe[2] * qx + pe[6] * qy + pe[10] * qz;
        var nl = Math.hypot(wnx, wny, wnz) || 1;
        wnx /= nl; wny /= nl; wnz /= nl;
        pos.push(
          pe[0] * px + pe[4] * py + pe[8] * pz + pe[12] + wnx * 0.0045,
          pe[1] * px + pe[5] * py + pe[9] * pz + pe[13] + wny * 0.0045,
          pe[2] * px + pe[6] * py + pe[10] * pz + pe[14] + wnz * 0.0045
        );
        nor.push(wnx, wny, wnz);
        uv.push(flip ? 0.5 - px / w : px / w + 0.5, py / h + 0.5);
      }
      // One candidate triangle -> projector space in the arrays
      // above; false when the box's garment-space AABB already
      // rules it out (the cheap reject, before any matrix work).
      function prepTri(o) {
        var gx0 = soupPos[o], gx1 = soupPos[o + 3], gx2 = soupPos[o + 6];
        if (Math.max(gx0, gx1, gx2) < bx0 || Math.min(gx0, gx1, gx2) > bx1) return false;
        var gy0 = soupPos[o + 1], gy1 = soupPos[o + 4], gy2 = soupPos[o + 7];
        if (Math.max(gy0, gy1, gy2) < by0 || Math.min(gy0, gy1, gy2) > by1) return false;
        var gz0 = soupPos[o + 2], gz1 = soupPos[o + 5], gz2 = soupPos[o + 8];
        if (Math.max(gz0, gz1, gz2) < bz0 || Math.min(gz0, gz1, gz2) > bz1) return false;
        for (var k = 0; k < 3; k++) {
          var px = soupPos[o + k * 3], py = soupPos[o + k * 3 + 1], pz = soupPos[o + k * 3 + 2];
          lx[k] = ie[0] * px + ie[4] * py + ie[8] * pz + ie[12];
          ly[k] = ie[1] * px + ie[5] * py + ie[9] * pz + ie[13];
          lz[k] = ie[2] * px + ie[6] * py + ie[10] * pz + ie[14];
          var qx = soupNor[o + k * 3], qy = soupNor[o + k * 3 + 1], qz = soupNor[o + k * 3 + 2];
          nx[k] = ie[0] * qx + ie[4] * qy + ie[8] * qz;
          ny[k] = ie[1] * qx + ie[5] * qy + ie[9] * qz;
          nz[k] = ie[2] * qx + ie[6] * qy + ie[10] * qz;
        }
        return true;
      }
      function outsideBox() {
        return Math.max(lx[0], lx[1], lx[2]) < -hw || Math.min(lx[0], lx[1], lx[2]) > hw ||
               Math.max(ly[0], ly[1], ly[2]) < -hh || Math.min(ly[0], ly[1], ly[2]) > hh ||
               Math.max(lz[0], lz[1], lz[2]) < -hd || Math.min(lz[0], lz[1], lz[2]) > hd;
      }
      /* SHEET GUARD, pass 1: a heightfield of the front sheet over
         the print rect. These garments are closed shells — every
         panel has an outer AND an inner wall, and the back panel's
         inner wall faces the projector — so neither the facing
         test nor the box alone can keep a front print off the
         back. The guard can: for each cell it records the front
         sheet's TRUE height at the cell's own center (each
         triangle's barycentric height there, clamped to the box's
         front plane — cloth bulging past the plane cannot be
         printed on, so it must not define the sheet either).
         Triangles too slivered to cover any cell center stamp
         their clamped peak at their centroid cell instead, so
         every candidate contributes. Pass 2 (in the loop below)
         compares each triangle against this heightfield AT ITS
         OWN XY. The earlier design stamped each triangle's peak
         height across its whole footprint and compared centroids
         against a neighborhood maximum: on curved cloth the
         reference stood proud of the real surface by the slope
         times the sampling distance, so the guard rejected the
         print's own sheet — ragged holes in large prints on the
         chest, shoulders, sleeves and sides. Measured on the real
         models across 60 placements, the heightfield cuts those
         holes by ~74% (weighted coverage 98.3% -> 99.5%) while the
         opposite panel stays unreachable behind the depth budget.
         Front means front, back means back. */
      var GRID = 96;
      var frontZ = new Float32Array(GRID * GRID).fill(-Infinity);
      for (var pi = 0; pi < cand.length; pi++) {
        if (!prepTri(cand[pi] * 9) || outsideBox()) continue;
        var sx0 = clamp(Math.floor((Math.min(lx[0], lx[1], lx[2]) + hw) / w * GRID), 0, GRID - 1);
        var sx1 = clamp(Math.floor((Math.max(lx[0], lx[1], lx[2]) + hw) / w * GRID), 0, GRID - 1);
        var sy0 = clamp(Math.floor((Math.min(ly[0], ly[1], ly[2]) + hh) / h * GRID), 0, GRID - 1);
        var sy1 = clamp(Math.floor((Math.max(ly[0], ly[1], ly[2]) + hh) / h * GRID), 0, GRID - 1);
        var den1 = (ly[1] - ly[2]) * (lx[0] - lx[2]) + (lx[2] - lx[1]) * (ly[0] - ly[2]);
        var stamped = false;
        if (Math.abs(den1) > 1e-12) {
          for (var sy = sy0; sy <= sy1; sy++) {
            for (var sx = sx0; sx <= sx1; sx++) {
              var ccx2 = -hw + (sx + 0.5) / GRID * w, ccy2 = -hh + (sy + 0.5) / GRID * h;
              var bw0 = ((ly[1] - ly[2]) * (ccx2 - lx[2]) + (lx[2] - lx[1]) * (ccy2 - ly[2])) / den1;
              var bw1 = ((ly[2] - ly[0]) * (ccx2 - lx[2]) + (lx[0] - lx[2]) * (ccy2 - ly[2])) / den1;
              var bw2 = 1 - bw0 - bw1;
              if (bw0 < -1e-6 || bw1 < -1e-6 || bw2 < -1e-6) continue;
              var bz = bw0 * lz[0] + bw1 * lz[1] + bw2 * lz[2];
              if (bz > hd) bz = hd;
              var gi2 = sy * GRID + sx;
              if (bz > frontZ[gi2]) frontZ[gi2] = bz;
              stamped = true;
            }
          }
        }
        if (!stamped) {
          var gcx0 = clamp(Math.floor(((lx[0] + lx[1] + lx[2]) / 3 + hw) / w * GRID), 0, GRID - 1);
          var gcy0 = clamp(Math.floor(((ly[0] + ly[1] + ly[2]) / 3 + hh) / h * GRID), 0, GRID - 1);
          var mz2 = Math.min(hd, Math.max(lz[0], lz[1], lz[2]));
          var gi3 = gcy0 * GRID + gcx0;
          if (mz2 > frontZ[gi3]) frontZ[gi3] = mz2;
        }
      }
      for (var ci = 0; ci < cand.length; ci++) {
        var o = cand[ci] * 9, k;
        if (!prepTri(o)) continue;
        // Facing test: a triangle belongs to this print unless ALL of
        // its normals face well away — folds and curved edges keep
        // their share of the art (no torn rims), while the opposite
        // panel's outer wall (every normal pointing away) is excluded
        // here. The threshold is -0.35 (about 110° from the
        // projector): at -0.15, triangles on a surface wrapping
        // around a shoulder or side were dropped even though they
        // are the print's own cloth, leaving holes at the wrap edge.
        // The sheet guard below is what actually keeps the far side
        // out, so the facing test can afford to be generous.
        if (nz[0] < -0.35 && nz[1] < -0.35 && nz[2] < -0.35) continue;
        // Sheet guard, pass 2: the front sheet's height at this
        // triangle's own XY, from the heightfield. A triangle lying
        // well behind it sits on a different sheet — the opposite
        // panel's inner wall, the far side of a sleeve — and takes
        // no print. The tolerance only has to cover the shell's own
        // wall thickness and the heightfield's sampling error now
        // that the comparison is point-to-point, so it is much
        // tighter than the old neighborhood-max test's. A cell the
        // heightfield never stamped (a silhouette sliver) falls
        // back to the neighborhood maximum, as before.
        var ccx = (lx[0] + lx[1] + lx[2]) / 3, ccy = (ly[0] + ly[1] + ly[2]) / 3, ccz = (lz[0] + lz[1] + lz[2]) / 3;
        var gcx = clamp(Math.floor((ccx + hw) / w * GRID), 0, GRID - 1);
        var gcy = clamp(Math.floor((ccy + hh) / h * GRID), 0, GRID - 1);
        var fz = frontZ[gcy * GRID + gcx];
        if (fz === -Infinity) {
          for (var gy2 = Math.max(0, gcy - 1); gy2 <= Math.min(GRID - 1, gcy + 1); gy2++) {
            for (var gx2 = Math.max(0, gcx - 1); gx2 <= Math.min(GRID - 1, gcx + 1); gx2++) {
              if (frontZ[gy2 * GRID + gx2] > fz) fz = frontZ[gy2 * GRID + gx2];
            }
          }
        }
        // Triangles the sheet flood-fill reached are the anchor's own
        // cloth: they skip the guard (a fold, or a sleeve overhanging
        // them, must not cost them the print). Everything else still
        // faces the guard, so the inner wall and the opposite panel
        // stay out.
        if (!(sheet && sheet[cand[ci]]) && ccz < fz - 0.065) continue;
        // fast reject: whole triangle outside any box face
        if (outsideBox()) continue;
        // Fast path: the garment's triangles are tiny, so most are
        // wholly inside the box — emit them directly and skip the
        // polygon clipper (and its allocations) entirely.
        if (Math.abs(lx[0]) <= hw && Math.abs(lx[1]) <= hw && Math.abs(lx[2]) <= hw &&
            Math.abs(ly[0]) <= hh && Math.abs(ly[1]) <= hh && Math.abs(ly[2]) <= hh &&
            Math.abs(lz[0]) <= hd && Math.abs(lz[1]) <= hd && Math.abs(lz[2]) <= hd) {
          emitVert(lx[0], ly[0], lz[0], nx[0], ny[0], nz[0]);
          emitVert(lx[1], ly[1], lz[1], nx[1], ny[1], nz[1]);
          emitVert(lx[2], ly[2], lz[2], nx[2], ny[2], nz[2]);
          continue;
        }
        var poly = [
          { x: lx[0], y: ly[0], z: lz[0], nx: nx[0], ny: ny[0], nz: nz[0] },
          { x: lx[1], y: ly[1], z: lz[1], nx: nx[1], ny: ny[1], nz: nz[1] },
          { x: lx[2], y: ly[2], z: lz[2], nx: nx[2], ny: ny[2], nz: nz[2] }
        ];
        poly = clipPolyPlane(poly, 0, hw, 1);  poly = clipPolyPlane(poly, 0, hw, -1);
        poly = clipPolyPlane(poly, 1, hh, 1);  poly = clipPolyPlane(poly, 1, hh, -1);
        poly = clipPolyPlane(poly, 2, hd, 1);  poly = clipPolyPlane(poly, 2, hd, -1);
        if (poly.length < 3) continue;
        for (var f = 1; f < poly.length - 1; f++) {
          var fan = [poly[0], poly[f], poly[f + 1]];
          for (k = 0; k < 3; k++) {
            var p = fan[k];
            emitVert(p.x, p.y, p.z, p.nx, p.ny, p.nz);
          }
        }
      }
      var g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      return g;
    }

    /* Spatial buckets over the soup triangles, keyed on garment-space
       XYZ (3D, so front and back panels never share a bucket column). */
    var BUCKET = 0.25;
    function bucketKey(ix, iy, iz) { return ((ix + 64) * 2048 + (iy + 64)) * 2048 + (iz + 64); }
    function regionGather(region, x0, y0, z0, x1, y1, z1) {
      decalStamp++;
      var out = [];
      var ix0 = Math.floor(x0 / BUCKET), ix1 = Math.floor(x1 / BUCKET);
      var iy0 = Math.floor(y0 / BUCKET), iy1 = Math.floor(y1 / BUCKET);
      var iz0 = Math.floor(z0 / BUCKET), iz1 = Math.floor(z1 / BUCKET);
      for (var ix = ix0; ix <= ix1; ix++) {
        for (var iy = iy0; iy <= iy1; iy++) {
          for (var iz = iz0; iz <= iz1; iz++) {
            var arr = region.buckets[bucketKey(ix, iy, iz)];
            if (!arr) continue;
            for (var i = 0; i < arr.length; i++) {
              var t = arr[i];
              if (region.stamp[t] === decalStamp) continue;
              region.stamp[t] = decalStamp;
              out.push(t);
            }
          }
        }
      }
      return out;
    }

    /* THREE.JS SCENE — the canvas is transparent (the CSS gradient is the
       backdrop); the ground is a soft radial pool + shadow catcher that fades out. */
    var stage = $('stage'), canvas = $('gl');
    // WebGL is the one hard requirement: probe first, so a browser without it
    // gets a clear message instead of a spinner running forever over a dead page.
    var webglOK = false;
    try {
      var probeCanvas = document.createElement('canvas');
      var probeCtx = window.WebGLRenderingContext && (probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl'));
      webglOK = !!probeCtx;
      if (probeCtx) {
        var loseExt = probeCtx.getExtension('WEBGL_lose_context');
        if (loseExt) loseExt.loseContext(); // hand the context slot back to the real renderer
      }
    } catch (e) { webglOK = false; }
    if (!webglOK) {
      $('loadingTxt').textContent = 'WebGL is not available in this browser, so the 3D preview cannot start. Please try a recent version of Chrome, Edge, Firefox or Safari.';
      var spinEl = document.querySelector('.spinner');
      if (spinEl) spinEl.style.display = 'none';
      throw new Error('webgl-unavailable');
    }
    // If the three.js bundle itself failed to load, the page would sit on the
    // loading spinner forever with no explanation. Say so, in the same place.
    if (!window.THREE || !THREE.WebGLRenderer || !THREE.GLTFLoader || !THREE.OrbitControls || !THREE.RoomEnvironment) {
      $('loadingTxt').textContent = 'The 3D library failed to load, so the preview cannot start. Please check your connection and reload the page.';
      var spinEl2 = document.querySelector('.spinner');
      if (spinEl2) spinEl2.style.display = 'none';
      throw new Error('three-unavailable');
    }
    var renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, preserveDrawingBuffer: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    // Software rasterizers (CI capture, VMs) get a low-power path so the page
    // stays responsive there; real GPUs get the full treatment.
    var glCtx = renderer.getContext();
    var dbgInfo = glCtx.getExtension('WEBGL_debug_renderer_info');
    var glName = dbgInfo ? String(glCtx.getParameter(dbgInfo.UNMASKED_RENDERER_WEBGL)) : '';
    var lowPower = /swiftshader|llvmpipe|software/i.test(glName);
    if (lowPower) renderer.setPixelRatio(1);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    var scene = new THREE.Scene();
    scene.background = null;

    var camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
    camera.position.set(3.4, 2.1, 5.4);

    // Deferred: environment reflections are polish, not first paint.
    setTimeout(function () {
      if (lowPower) return;
      try {
        var pmrem = new THREE.PMREMGenerator(renderer);
        scene.environment = pmrem.fromScene(new THREE.RoomEnvironment(), 0.04).texture;
      } catch (e) { /* lights alone still shade the fabric */ }
    }, 40);

    var keyLight = new THREE.DirectionalLight(0xffffff, 2.6);
    keyLight.position.set(4, 7, 5);
    keyLight.castShadow = !lowPower;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.left = -4; keyLight.shadow.camera.right = 4;
    keyLight.shadow.camera.top = 5; keyLight.shadow.camera.bottom = -3;
    keyLight.shadow.camera.far = 25; keyLight.shadow.bias = -0.0004; keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);
    var fillLight = new THREE.DirectionalLight(0xdfe8ff, 0.85);
    fillLight.position.set(-5, 3, 2); scene.add(fillLight);
    var rimLight = new THREE.DirectionalLight(0xffffff, 1.5);
    rimLight.position.set(-2, 5, -6); scene.add(rimLight);
    scene.add(new THREE.AmbientLight(0xffffff, 0.25));

    // Soft pool of tone under the garment + an invisible shadow catcher.
    function makePoolTexture() {
      var c = document.createElement('canvas'); c.width = c.height = 256;
      var g = c.getContext('2d');
      var grad = g.createRadialGradient(128, 128, 10, 128, 128, 128);
      grad.addColorStop(0, 'rgba(255,255,255,0.85)');
      grad.addColorStop(0.55, 'rgba(255,255,255,0.38)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad; g.fillRect(0, 0, 256, 256);
      return new THREE.CanvasTexture(c);
    }
    var poolMat = new THREE.MeshBasicMaterial({ map: makePoolTexture(), transparent: true, depthWrite: false });
    var pool = new THREE.Mesh(new THREE.CircleGeometry(7.5, 48), poolMat);
    pool.rotation.x = -Math.PI / 2; pool.position.y = -0.012;
    scene.add(pool);
    var ground = new THREE.Mesh(
      new THREE.CircleGeometry(9, 48),
      new THREE.ShadowMaterial({ opacity: 0.22 })
    );
    ground.rotation.x = -Math.PI / 2; ground.position.y = 0; ground.receiveShadow = true;
    scene.add(ground);

    var darkScheme = window.matchMedia('(prefers-color-scheme: dark)');
    // The opaque Snapshot paints the stage's gradient into the PNG, so
    // the export matches what the user sees instead of a flat fill.
    var snapshotStops = ['#ccd1d9', '#a9b0bb', '#8f97a3'];
    function applyScheme() {
      if (darkScheme.matches) { poolMat.color.set('#43464e'); snapshotStops = ['#3b3f47', '#272a30', '#17191d']; }
      else { poolMat.color.set('#969ea9'); snapshotStops = ['#ccd1d9', '#a9b0bb', '#8f97a3']; }
    }
    applyScheme();
    if (darkScheme.addEventListener) darkScheme.addEventListener('change', applyScheme);

    var controls = new THREE.OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 1.02, 0);
    controls.enableDamping = true; controls.dampingFactor = 0.06;
    controls.minDistance = 2.4; controls.maxDistance = 16;
    controls.maxPolarAngle = Math.PI * 0.62; controls.minPolarAngle = Math.PI * 0.16;
    controls.enablePan = false;
    controls.autoRotateSpeed = 2.2;

    // One shared fabric material for both garments — color is a live uniform.
    var fabricMat = new THREE.MeshStandardMaterial({
      color: state.color.hex, roughness: 0.95, metalness: 0, side: THREE.DoubleSide
    });

    var garmentGroup = new THREE.Group();   // floats gently; holds model + decals + gizmo
    scene.add(garmentGroup);
    var modelWrap = new THREE.Group();
    var decalGroup = new THREE.Group();
    garmentGroup.add(modelWrap); garmentGroup.add(decalGroup);

    /* ============================================================
       SELECTION GIZMO
       Outline + handles for the selected print, living in the
       print's projector frame so they hug the cloth: drag the body
       to move, a corner to resize, the top handle to rotate.
       depthTest is off so the handles stay grabbable; a per-frame
       facing check hides the whole gizmo when its side of the
       garment faces away from the camera.
       Hit proxies use a colorWrite-off material (not visible:false)
       so raycasting them is guaranteed to work in every build.
    ============================================================ */
    var ACCENT_HEX = 0xe8480f;
    var gizmo = new THREE.Group();
    gizmo.matrixAutoUpdate = false;
    gizmo.visible = false;
    gizmo.renderOrder = 999;
    garmentGroup.add(gizmo);
    var gizmoOutlineMat = new THREE.LineBasicMaterial({ color: ACCENT_HEX, depthTest: false, transparent: true });
    var gizmoHandleMat = new THREE.MeshBasicMaterial({ color: ACCENT_HEX, depthTest: false, transparent: true });
    var hitMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, transparent: true });
    // Unit spheres, scaled per print in buildGizmo: handle and
    // hit-proxy sizes follow the print, so a small print's corners
    // stay individually grabbable instead of drowning under four
    // fixed-size proxies that all overlap each other.
    var gizmoBallGeo = new THREE.SphereGeometry(1, 20, 14);
    var gizmoProxyGeo = new THREE.SphereGeometry(1, 10, 8);
    var gizmoParts = { outline: null, link: null, corners: [], rotate: null, proxies: [] };
    function clearGizmo() {
      gizmoParts.corners = []; gizmoParts.proxies = []; gizmoParts.rotate = null;
      while (gizmo.children.length) {
        var ch = gizmo.children.pop();
        if (ch.geometry && ch.geometry !== gizmoBallGeo && ch.geometry !== gizmoProxyGeo) ch.geometry.dispose();
        gizmo.remove(ch);
      }
      gizmoParts.outline = null; gizmoParts.link = null;
    }
    function buildGizmo(L, w, h) {
      clearGizmo();
      var z = 0.02, hw = w / 2, hh = h / 2;
      var mn = Math.min(w, h);
      var ballR = clamp(mn * 0.14, 0.024, 0.045);
      var proxyR = clamp(mn * 0.30, 0.075, 0.16);
      var linkLen = clamp(hh * 0.5, 0.12, 0.26);
      var rect = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-hw, -hh, z), new THREE.Vector3(hw, -hh, z),
        new THREE.Vector3(hw, -hh, z), new THREE.Vector3(hw, hh, z),
        new THREE.Vector3(hw, hh, z), new THREE.Vector3(-hw, hh, z),
        new THREE.Vector3(-hw, hh, z), new THREE.Vector3(-hw, -hh, z)
      ]);
      gizmoParts.outline = new THREE.LineSegments(rect, gizmoOutlineMat);
      gizmoParts.outline.renderOrder = 999;
      gizmo.add(gizmoParts.outline);
      var linkGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, hh, z), new THREE.Vector3(0, hh + linkLen, z)
      ]);
      gizmoParts.link = new THREE.Line(linkGeo, gizmoOutlineMat);
      gizmoParts.link.renderOrder = 999;
      gizmo.add(gizmoParts.link);
      [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].forEach(function (cc) {
        var ball = new THREE.Mesh(gizmoBallGeo, gizmoHandleMat);
        ball.position.set(cc[0], cc[1], z); ball.scale.setScalar(ballR); ball.renderOrder = 999;
        gizmo.add(ball); gizmoParts.corners.push(ball);
        var proxy = new THREE.Mesh(gizmoProxyGeo, hitMat);
        proxy.position.copy(ball.position); proxy.scale.setScalar(proxyR);
        proxy.userData.gizmoKind = 'scale';
        gizmo.add(proxy); gizmoParts.proxies.push(proxy);
      });
      var rot = new THREE.Mesh(gizmoBallGeo, gizmoHandleMat);
      rot.position.set(0, hh + linkLen, z); rot.scale.setScalar(ballR); rot.renderOrder = 999;
      gizmo.add(rot); gizmoParts.rotate = rot;
      var rotProxy = new THREE.Mesh(gizmoProxyGeo, hitMat);
      rotProxy.position.copy(rot.position); rotProxy.scale.setScalar(proxyR);
      rotProxy.userData.gizmoKind = 'rotate';
      gizmo.add(rotProxy); gizmoParts.proxies.push(rotProxy);
      gizmo.matrix.copy(L._proj);
      gizmo.visible = true;
    }
    var gizmoKey = '';
    function updateGizmo() {
      var L = getLayer(state.selectedId);
      if (!L || !L.visible || !L._proj || !decalMeshes[L.id]) { gizmo.visible = false; gizmoKey = ''; return; }
      var w = L.size * 0.0019, h = w / L.aspect;
      // Rebuilding the outline geometry is only needed when the print
      // or its size changes — the render loop keeps the frame's matrix
      // glued to the print every frame, so drags stay free of churn.
      var key = L.id + '|' + w.toFixed(4) + '|' + h.toFixed(4);
      if (key !== gizmoKey) { buildGizmo(L, w, h); gizmoKey = key; }
      else { gizmo.matrix.copy(L._proj); gizmo.visible = true; }
    }

    /* ============================================================
       GARMENT LOADING, TRIANGLE SOUP, BUCKETS & PICK PROXY
       The soup is every garment triangle baked into garmentGroup
       space. From it:
       - 3D buckets over a lightly decimated copy feed the decal
         clipper (its own facing test decides what belongs to a
         print, so sleeves/hood/sides are all reachable);
       - a vertex-clustered proxy mesh (~0.09 cells) feeds a BVH
         used for picking: near-instant per pointer move, and its
         smooth interpolated normals orient prints on any surface.
    ============================================================ */
    var garmentCache = {};   // key -> {wrap, region, proxy, bounds, height, chestY}
    var active = null;       // cache entry for the garment on stage
    var activeKey = null;    // its key — state.garment is only the *requested* garment
    var gltfLoader = new THREE.GLTFLoader();

    function buildSoup(root) {
      garmentGroup.updateMatrixWorld(true);
      var invGroup = new THREE.Matrix4().copy(garmentGroup.matrixWorld).invert();
      var posArr = [], norArr = [];
      var rel = new THREE.Matrix4(), nrm = new THREE.Matrix3();
      var p = new THREE.Vector3(), n = new THREE.Vector3();
      root.traverse(function (obj) {
        if (!obj.isMesh) return;
        rel.multiplyMatrices(invGroup, obj.matrixWorld);
        nrm.setFromMatrix4(rel);
        var geo = obj.geometry;
        var pa = geo.getAttribute('position'), na = geo.getAttribute('normal');
        var idx = geo.getIndex();
        var count = idx ? idx.count : pa.count;
        for (var i = 0; i < count; i++) {
          var vi = idx ? idx.getX(i) : i;
          p.fromBufferAttribute(pa, vi).applyMatrix4(rel);
          n.fromBufferAttribute(na, vi).applyMatrix3(nrm).normalize();
          posArr.push(p.x, p.y, p.z); norArr.push(n.x, n.y, n.z);
        }
      });
      return { pos: new Float32Array(posArr), nor: new Float32Array(norArr) };
    }

    function buildBuckets(soup) {
      var buckets = {};
      var pos = soup.pos, triCount = (pos.length / 9) | 0;
      var bmnx = Infinity, bmny = Infinity, bmnz = Infinity, bmxx = -Infinity, bmxy = -Infinity, bmxz = -Infinity;
      for (var t = 0; t < triCount; t++) {
        var o = t * 9;
        var mnx = Math.min(pos[o], pos[o + 3], pos[o + 6]);
        var mxx = Math.max(pos[o], pos[o + 3], pos[o + 6]);
        var mny = Math.min(pos[o + 1], pos[o + 4], pos[o + 7]);
        var mxy = Math.max(pos[o + 1], pos[o + 4], pos[o + 7]);
        var mnz = Math.min(pos[o + 2], pos[o + 5], pos[o + 8]);
        var mxz = Math.max(pos[o + 2], pos[o + 5], pos[o + 8]);
        if (mnx < bmnx) bmnx = mnx; if (mxx > bmxx) bmxx = mxx;
        if (mny < bmny) bmny = mny; if (mxy > bmxy) bmxy = mxy;
        if (mnz < bmnz) bmnz = mnz; if (mxz > bmxz) bmxz = mxz;
        for (var ix = Math.floor(mnx / BUCKET); ix <= Math.floor(mxx / BUCKET); ix++) {
          for (var iy = Math.floor(mny / BUCKET); iy <= Math.floor(mxy / BUCKET); iy++) {
            for (var iz = Math.floor(mnz / BUCKET); iz <= Math.floor(mxz / BUCKET); iz++) {
              var key = bucketKey(ix, iy, iz);
              (buckets[key] || (buckets[key] = [])).push(t);
            }
          }
        }
      }
      // Triangle adjacency over the soup, for the sheet flood-fill in
      // buildDecalGeometry: two triangles are neighbours when they
      // share an edge (two vertices). The soup's vertices are exact
      // copies of the indexed geometry's shared vertices, so equal
      // positions mean the same vertex. Built once per garment.
      var vmap = new Map();
      for (var v = 0; v < triCount * 3; v++) {
        var vk = Math.round(pos[v * 3] * 1e5) + ',' + Math.round(pos[v * 3 + 1] * 1e5) + ',' + Math.round(pos[v * 3 + 2] * 1e5);
        var varr = vmap.get(vk);
        if (!varr) { varr = []; vmap.set(vk, varr); }
        varr.push((v / 3) | 0);
      }
      var pairCount = new Map();
      vmap.forEach(function (arr) {
        for (var i = 0; i < arr.length; i++) {
          for (var j = i + 1; j < arr.length; j++) {
            if (arr[i] === arr[j]) continue;
            var a = arr[i] < arr[j] ? arr[i] : arr[j], b = arr[i] < arr[j] ? arr[j] : arr[i];
            var pk = a * triCount + b;
            pairCount.set(pk, (pairCount.get(pk) || 0) + 1);
          }
        }
      });
      var adjTmp = [];
      for (var t2 = 0; t2 < triCount; t2++) adjTmp.push([]);
      pairCount.forEach(function (cnt, pk) {
        if (cnt < 2) return;
        var a2 = Math.floor(pk / triCount), b2 = pk - a2 * triCount;
        adjTmp[a2].push(b2); adjTmp[b2].push(a2);
      });
      var adjOff = new Int32Array(triCount + 1), adjTotal = 0;
      for (var t3 = 0; t3 < triCount; t3++) { adjOff[t3] = adjTotal; adjTotal += adjTmp[t3].length; }
      adjOff[triCount] = adjTotal;
      var adjData = new Int32Array(adjTotal);
      for (var t4 = 0; t4 < triCount; t4++) {
        for (var n = 0; n < adjTmp[t4].length; n++) adjData[adjOff[t4] + n] = adjTmp[t4][n];
      }
      return { pos: soup.pos, nor: soup.nor, buckets: buckets, stamp: new Int32Array(triCount), triCount: triCount, adj: adjData, adjOff: adjOff, center: [(bmnx + bmxx) / 2, (bmny + bmxy) / 2, (bmnz + bmxz) / 2] };
    }

    /* Vertex clustering. The cluster KEY is taken from the vertex
       position pushed along its own normal (keyOff): these garments
       are closed shells whose two walls sit millimetres apart with
       opposite normals, so keying on raw position merges both walls
       into one cluster — positions averaged to mid-wall, normals
       averaged to mush. Triangles built from that soup zigzag
       between the walls, which is exactly what tore prints into a
       corrupted mosaic and let them surface on both panels at
       once. Pushed apart along their normals by more than the cell
       diagonal, the two walls always land in different clusters,
       so every cluster — and every triangle built from it — stays
       on ONE sheet of cloth, with clean positions and normals. */
    function buildProxy(soup, bounds, cell, keyOff) {
      var pos = soup.pos, nor = soup.nor, nv = (pos.length / 3) | 0;
      var ids = new Int32Array(nv);
      var cmap = new Map();
      var cPos = [], cNor = [], cCnt = [];
      var i, key, e;
      for (i = 0; i < nv; i++) {
        var x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
        var kx = x + nor[i * 3] * keyOff, ky = y + nor[i * 3 + 1] * keyOff, kz = z + nor[i * 3 + 2] * keyOff;
        var ix = Math.floor((kx - bounds.minX) / cell), iy = Math.floor((ky - bounds.minY) / cell), iz = Math.floor((kz - bounds.minZ) / cell);
        key = (ix * 512 + iy) * 512 + iz;
        e = cmap.get(key);
        if (e === undefined) {
          e = cPos.length / 3;
          cmap.set(key, e);
          cPos.push(0, 0, 0); cNor.push(0, 0, 0); cCnt.push(0);
        }
        ids[i] = e;
        cPos[e * 3] += x; cPos[e * 3 + 1] += y; cPos[e * 3 + 2] += z;
        cNor[e * 3] += nor[i * 3]; cNor[e * 3 + 1] += nor[i * 3 + 1]; cNor[e * 3 + 2] += nor[i * 3 + 2];
        cCnt[e]++;
      }
      var C = cCnt.length;
      var pArr = new Float32Array(C * 3), nArr = new Float32Array(C * 3);
      for (i = 0; i < C; i++) {
        var inv1 = 1 / cCnt[i];
        pArr[i * 3] = cPos[i * 3] * inv1; pArr[i * 3 + 1] = cPos[i * 3 + 1] * inv1; pArr[i * 3 + 2] = cPos[i * 3 + 2] * inv1;
        var nx = cNor[i * 3], ny = cNor[i * 3 + 1], nz = cNor[i * 3 + 2];
        var nl = Math.hypot(nx, ny, nz) || 1;
        nArr[i * 3] = nx / nl; nArr[i * 3 + 1] = ny / nl; nArr[i * 3 + 2] = nz / nl;
      }
      var seen = new Set(), idxArr = [];
      var triCount = (nv / 3) | 0;
      for (var t = 0; t < triCount; t++) {
        var a = ids[t * 3], b = ids[t * 3 + 1], cc = ids[t * 3 + 2];
        if (a === b || b === cc || a === cc) continue;
        var k2 = (a * C + b) * C + cc;
        if (seen.has(k2)) continue;
        seen.add(k2);
        idxArr.push(a, b, cc);
      }
      var geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pArr, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nArr, 3));
      geo.setIndex(idxArr);
      geo.computeBoundingSphere();
      var mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ side: THREE.FrontSide }));
      mesh.updateMatrixWorld(true);
      return mesh;
    }

    /* ============================================================
       PICKING — a small BVH over the proxy triangles.
       three.js' built-in raycast tests every proxy triangle on
       every call (tens of thousands per pointer move — a major
       source of drag lag). The BVH answers the same query in
       microseconds, and it accepts both winding directions, so
       picking never misses cloth whose triangles wind inward.
       The returned normal is the proxy's smooth vertex normals
       interpolated at the hit and flipped toward the ray, so
       prints orient naturally on any curved surface.
    ============================================================ */
    function buildBVH(geo) {
      var pos = geo.getAttribute('position').array;
      var nor = geo.getAttribute('normal').array;
      var idx = geo.getIndex().array;
      var triCount = (idx.length / 3) | 0;
      var cent = new Float32Array(triCount * 3);
      var t, k, ax;
      for (t = 0; t < triCount; t++) {
        var a3 = idx[t * 3] * 3, b3 = idx[t * 3 + 1] * 3, c3 = idx[t * 3 + 2] * 3;
        cent[t * 3] = (pos[a3] + pos[b3] + pos[c3]) / 3;
        cent[t * 3 + 1] = (pos[a3 + 1] + pos[b3 + 1] + pos[c3 + 1]) / 3;
        cent[t * 3 + 2] = (pos[a3 + 2] + pos[b3 + 2] + pos[c3 + 2]) / 3;
      }
      var order = new Int32Array(triCount);
      for (t = 0; t < triCount; t++) order[t] = t;
      var nodes = [];
      function build(start, count) {
        var ni = nodes.length;
        var node = { mnx: Infinity, mny: Infinity, mnz: Infinity, mxx: -Infinity, mxy: -Infinity, mxz: -Infinity, left: -1, right: -1, start: start, count: count };
        nodes.push(node);
        var i, vi;
        for (i = start; i < start + count; i++) {
          var tr = order[i];
          for (k = 0; k < 3; k++) {
            vi = idx[tr * 3 + k] * 3;
            if (pos[vi] < node.mnx) node.mnx = pos[vi]; if (pos[vi] > node.mxx) node.mxx = pos[vi];
            if (pos[vi + 1] < node.mny) node.mny = pos[vi + 1]; if (pos[vi + 1] > node.mxy) node.mxy = pos[vi + 1];
            if (pos[vi + 2] < node.mnz) node.mnz = pos[vi + 2]; if (pos[vi + 2] > node.mxz) node.mxz = pos[vi + 2];
          }
        }
        if (count <= 10) return ni;
        var cmn = [Infinity, Infinity, Infinity], cmx = [-Infinity, -Infinity, -Infinity];
        for (i = start; i < start + count; i++) {
          var co = order[i] * 3;
          for (ax = 0; ax < 3; ax++) {
            if (cent[co + ax] < cmn[ax]) cmn[ax] = cent[co + ax];
            if (cent[co + ax] > cmx[ax]) cmx[ax] = cent[co + ax];
          }
        }
        var ex = cmx[0] - cmn[0], ey = cmx[1] - cmn[1], ez = cmx[2] - cmn[2];
        var axis = ex > ey ? (ex > ez ? 0 : 2) : (ey > ez ? 1 : 2);
        var mid = (cmn[axis] + cmx[axis]) / 2;
        var lo = start, hi = start + count - 1, tmp;
        while (lo <= hi) {
          if (cent[order[lo] * 3 + axis] <= mid) { lo++; }
          else { tmp = order[lo]; order[lo] = order[hi]; order[hi] = tmp; hi--; }
        }
        var split = lo;
        if (split === start || split === start + count) split = start + (count >> 1);
        node.left = build(start, split - start);
        node.right = build(split, start + count - split);
        node.count = 0;
        return ni;
      }
      if (triCount) build(0, triCount);
      return { pos: pos, nor: nor, idx: idx, order: order, nodes: nodes };
    }
    function raycastBVH(bvh, o, d, maxDist) {
      var pos = bvh.pos, nor = bvh.nor, idx = bvh.idx, order = bvh.order, nodes = bvh.nodes;
      if (!nodes.length) return null;
      var best = maxDist, hitTri = -1, hitU = 0, hitV = 0;
      var stack = [0];
      while (stack.length) {
        var node = nodes[stack.pop()];
        // Slab test against the running best distance.
        var tmin = 0, tmax = best, ok = true;
        var mins = [node.mnx, node.mny, node.mnz], maxs = [node.mxx, node.mxy, node.mxz];
        var oa = [o.x, o.y, o.z], da = [d.x, d.y, d.z];
        for (var ax = 0; ax < 3; ax++) {
          if (Math.abs(da[ax]) < 1e-12) {
            if (oa[ax] < mins[ax] || oa[ax] > maxs[ax]) { ok = false; break; }
          } else {
            var inv = 1 / da[ax];
            var t1 = (mins[ax] - oa[ax]) * inv, t2 = (maxs[ax] - oa[ax]) * inv;
            if (t1 > t2) { var tt = t1; t1 = t2; t2 = tt; }
            if (t1 > tmin) tmin = t1;
            if (t2 < tmax) tmax = t2;
            if (tmin > tmax) { ok = false; break; }
          }
        }
        if (!ok) continue;
        if (node.count > 0) {
          for (var i = node.start; i < node.start + node.count; i++) {
            var tr = order[i];
            var a3 = idx[tr * 3] * 3, b3 = idx[tr * 3 + 1] * 3, c3 = idx[tr * 3 + 2] * 3;
            var axp = pos[a3], ayp = pos[a3 + 1], azp = pos[a3 + 2];
            var e1x = pos[b3] - axp, e1y = pos[b3 + 1] - ayp, e1z = pos[b3 + 2] - azp;
            var e2x = pos[c3] - axp, e2y = pos[c3 + 1] - ayp, e2z = pos[c3 + 2] - azp;
            var pvx = d.y * e2z - d.z * e2y, pvy = d.z * e2x - d.x * e2z, pvz = d.x * e2y - d.y * e2x;
            var det = e1x * pvx + e1y * pvy + e1z * pvz;
            if (Math.abs(det) < 1e-12) continue;
            var invDet = 1 / det;
            var tx = o.x - axp, ty = o.y - ayp, tz = o.z - azp;
            var u = (tx * pvx + ty * pvy + tz * pvz) * invDet;
            if (u < -1e-6 || u > 1 + 1e-6) continue;
            var qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
            var v = (d.x * qx + d.y * qy + d.z * qz) * invDet;
            if (v < -1e-6 || u + v > 1 + 1e-6) continue;
            var tt2 = (e2x * qx + e2y * qy + e2z * qz) * invDet;
            if (tt2 > 1e-5 && tt2 < best) { best = tt2; hitTri = tr; hitU = u; hitV = v; }
          }
        } else {
          stack.push(node.left, node.right);
        }
      }
      if (hitTri < 0) return null;
      var a3 = idx[hitTri * 3] * 3, b3 = idx[hitTri * 3 + 1] * 3, c3 = idx[hitTri * 3 + 2] * 3;
      var w0 = 1 - hitU - hitV;
      var point = new THREE.Vector3(
        o.x + d.x * best, o.y + d.y * best, o.z + d.z * best
      );
      var n = new THREE.Vector3(
        nor[a3] * w0 + nor[b3] * hitU + nor[c3] * hitV,
        nor[a3 + 1] * w0 + nor[b3 + 1] * hitU + nor[c3 + 1] * hitV,
        nor[a3 + 2] * w0 + nor[b3 + 2] * hitU + nor[c3 + 2] * hitV
      );
      if (n.lengthSq() < 1e-10) {
        // Degenerate vertex normals: fall back to the face normal.
        var f1 = new THREE.Vector3(pos[b3] - pos[a3], pos[b3 + 1] - pos[a3 + 1], pos[b3 + 2] - pos[a3 + 2]);
        var f2 = new THREE.Vector3(pos[c3] - pos[a3], pos[c3 + 1] - pos[a3 + 1], pos[c3 + 2] - pos[a3 + 2]);
        n.crossVectors(f1, f2);
        if (n.lengthSq() < 1e-10) n.set(0, 0, 1);
      }
      n.normalize();
      if (n.dot(d) > 0) n.negate(); // the normal always faces the picker
      return { point: point, normal: n, dist: best };
    }
    /* Expand an indexed clustered geometry back into a plain
       triangle soup (per-corner positions + smooth normals) in the
       shape buildBuckets / the decal clipper consume. */
    function expandSoup(geo) {
      var pa = geo.getAttribute('position'), na = geo.getAttribute('normal');
      var idx = geo.getIndex();
      var count = idx ? idx.count : pa.count;
      var pos = new Float32Array(count * 3), nor = new Float32Array(count * 3);
      for (var i = 0; i < count; i++) {
        var vi = idx ? idx.getX(i) : i;
        pos[i * 3] = pa.getX(vi); pos[i * 3 + 1] = pa.getY(vi); pos[i * 3 + 2] = pa.getZ(vi);
        nor[i * 3] = na.getX(vi); nor[i * 3 + 1] = na.getY(vi); nor[i * 3 + 2] = na.getZ(vi);
      }
      return { pos: pos, nor: nor };
    }

    /* Raycast the garment in garment space -> {point, normal} | null. */
    function pickSurfaceFrom(origin, dir, maxDist) {
      if (!active || !active.bvh) return null;
      return raycastBVH(active.bvh, origin, dir, maxDist || Infinity);
    }

    function processGarment(key, modelScene) {
      var cfg = GARMENTS[key];
      // Neutralize Sketchfab wrapper rotations where the raw geometry
      // is already Y-up (t-shirt); names come from the file itself.
      modelScene.traverse(function (obj) {
        if (cfg.strip.indexOf(obj.name) >= 0) {
          obj.position.set(0, 0, 0); obj.quaternion.identity(); obj.scale.set(1, 1, 1);
        }
      });
      modelScene.traverse(function (obj) {
        if (obj.isMesh) {
          obj.material = fabricMat;
          obj.castShadow = true; obj.receiveShadow = true;
        }
      });
      // Normalize: fit height ~2.05 (and width <= ~3.1), ground at y = 0, centered.
      modelScene.updateMatrixWorld(true);
      var box = new THREE.Box3().setFromObject(modelScene);
      var size = box.getSize(new THREE.Vector3());
      var center = box.getCenter(new THREE.Vector3());
      var s = Math.min(2.05 / size.y, 3.1 / size.x);
      var inner = new THREE.Group();
      inner.scale.setScalar(s);
      inner.position.set(-center.x * s, -box.min.y * s, -center.z * s);
      inner.add(modelScene);
      var wrap = new THREE.Group();
      wrap.add(inner);

      var height = size.y * s;
      var chestY = height * 0.64;
      // The soup build needs the wrap inside garmentGroup (it bakes
      // world matrices), but if the user has already switched to
      // another garment while this one was loading, the stage must
      // keep showing theirs — restore it when the soup is done.
      var prevWrapChildren = modelWrap.children.slice();
      modelWrap.clear(); modelWrap.add(wrap);
      var soup = buildSoup(wrap);
      if (state.garment !== key) {
        modelWrap.clear();
        prevWrapChildren.forEach(function (ch) { modelWrap.add(ch); });
      }
      var bounds = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity };
      for (var i = 0; i < soup.pos.length; i += 3) {
        if (soup.pos[i] < bounds.minX) bounds.minX = soup.pos[i];
        if (soup.pos[i] > bounds.maxX) bounds.maxX = soup.pos[i];
        if (soup.pos[i + 1] < bounds.minY) bounds.minY = soup.pos[i + 1];
        if (soup.pos[i + 1] > bounds.maxY) bounds.maxY = soup.pos[i + 1];
        if (soup.pos[i + 2] < bounds.minZ) bounds.minZ = soup.pos[i + 2];
        if (soup.pos[i + 2] > bounds.maxZ) bounds.maxZ = soup.pos[i + 2];
      }
      var proxy = buildProxy(soup, bounds, 0.09, 0.09);
      // The decal clipper works on a lightly decimated copy of the
      // cloth (0.03 cells instead of the raw 375k-triangle soup):
      // fine enough that the wrapped art follows folds without
      // visible faceting, coarse enough that a print's box still
      // holds few enough triangles to re-clip on every drag frame.
      // Picking keeps its own coarser proxy + BVH. Both clusterings
      // key on normal-offset positions (see buildProxy) so the two
      // walls of the shell never merge into one cluster.
      var decalSoup = expandSoup(buildProxy(soup, bounds, 0.03, 0.05).geometry);
      var entry = {
        wrap: wrap,
        region: buildBuckets(decalSoup),
        proxy: proxy,
        bvh: buildBVH(proxy.geometry),
        bounds: bounds, height: height, chestY: chestY
      };
      garmentCache[key] = entry;
      return entry;
    }

    function setLoading(on, label) {
      $('loadingTxt').textContent = label || 'Loading…';
      $('loading').classList.toggle('hide', !on);
      setLoadProgress(0, 0);
    }
    // Download progress for the 7–14 MB model files: a bare spinner gives
    // no sign of life on a slow connection.
    function setLoadProgress(loaded, total) {
      var bar = $('loadBar'), fill = $('loadFill'), pct = $('loadPct');
      if (!bar || !fill || !pct) return;
      if (total > 0) {
        var p = Math.min(100, Math.round(loaded / total * 100));
        bar.hidden = false; pct.hidden = false;
        fill.style.width = p + '%';
        bar.setAttribute('aria-valuenow', String(p));
        pct.textContent = p + '% · ' + (loaded / 1048576).toFixed(1) + ' / ' + (total / 1048576).toFixed(1) + ' MB';
      } else {
        bar.hidden = true; pct.hidden = true;
        fill.style.width = '0%';
      }
    }
    function activateGarment(key) {
      active = garmentCache[key];
      activeKey = key;
      $('errbox').style.display = 'none';
      modelWrap.clear(); modelWrap.add(active.wrap);
      // Prints keep their garment-space anchors across garments (both
      // models share the normalized frame); re-snap each one onto the
      // new cloth so nothing floats or sinks after a switch.
      state.layers.forEach(resnapLayer);
      rebuildAllDecals();
      renderLayers();
      markGarmentCards();
    }
    var pendingLoads = {};
    function loadGarment(key) {
      state.garment = key;
      markGarmentCards();
      if (garmentCache[key]) { setLoading(false); activateGarment(key); return; }
      setLoading(true, 'Loading the ' + GARMENTS[key].name + '…');
      // A garment already in flight is never fetched twice: rapid switching
      // used to start parallel loads of the same 7–14 MB file, racing to fill the cache.
      if (pendingLoads[key]) return;
      pendingLoads[key] = true;
      gltfLoader.load(GARMENTS[key].url, function (gltf) {
        delete pendingLoads[key];
        // The file is down; the garment still needs processing before it can
        // appear, so say so instead of leaving the bar parked at 100%.
        setLoading(true, 'Preparing the ' + GARMENTS[key].name + '…');
        processGarment(key, gltf.scene);
        // A load that finishes after the user switched away only fills the
        // cache — it must not hijack the stage, the picker or the overlay.
        if (state.garment !== key) { if (active) setLoading(false); return; }
        setLoading(false);
        activateGarment(key);
      }, function (ev) {
        if (ev.lengthComputable) setLoadProgress(ev.loaded, ev.total);
      }, function (err) {
        delete pendingLoads[key];
        if (state.garment !== key) return;
        setLoading(false);
        // The stage still shows the previous garment: put the selection back on
        // it, so the cards, picker and decals never claim a garment not on stage.
        if (activeKey && activeKey !== key) {
          state.garment = activeKey;
          markGarmentCards();
        }
        showError('Could not load the 3D model (' + GARMENTS[key].url + '). ' + (err && err.message ? err.message : '') + ' Click the garment card to retry.', true);
      });
    }

    /* ============================================================
       DECAL PLACEMENT
       The projector frame is built from the layer's anchor: +Z is
       the cloth normal at the anchor, X/Y are the print's axes —
       derived from garment up at the anchor (see TANGENT FRAMES),
       then rotated by the print's own rotation. The same frame
       drives the clipped geometry,
       the gizmo and the invisible hit-quad that makes the print
       grabbable anywhere inside its outline — not just on opaque
       pixels.
    ============================================================ */
    var decalMeshes = {};   // layerId -> THREE.Mesh (the clipped artwork)
    var hitQuads = {};      // layerId -> THREE.Mesh (invisible grab quad)
    var quadGeo = new THREE.PlaneGeometry(1, 1);
    /* Rebuilds are queued per layer and flushed once per frame, so a
       drag only ever re-clips the print actually being dragged. */
    var decalQueue = {}, decalFlushQueued = false;
    function scheduleDecalFor(L) {
      if (!L) return;
      // A layer that has been removed must never be rebuilt — a stale
      // queue entry (or a drag that outlived its layer) would
      // resurrect its print on the model.
      if (state.layers.indexOf(L) === -1) return;
      decalQueue[L.id] = L;
      if (decalFlushQueued) return;
      decalFlushQueued = true;
      requestAnimationFrame(function () {
        decalFlushQueued = false;
        var pending = decalQueue; decalQueue = {};
        Object.keys(pending).forEach(function (id) {
          if (state.layers.indexOf(pending[id]) !== -1) rebuildDecal(pending[id]);
        });
        updateGizmo();
      });
    }
    function scheduleDecals() { state.layers.forEach(scheduleDecalFor); }

    /* ============================================================
       TANGENT FRAMES — THE UPRIGHT RULE
       A print's frame is derived from garment up at its anchor,
       every time: Y is world up projected onto the cloth, X is
       perpendicular to it. The print's own rotation is the ONLY
       thing that ever turns it, so 0° always renders upright on
       the garment. An earlier design carried a tangent axis with
       the print and parallel-transported it across the cloth;
       transport accumulates twist as the path crosses curved
       surface (holonomy), so prints slowly rotated themselves
       while being dragged and could sit tilted by tens of degrees
       with the rotation control reading exactly 0°.
       Near a vertical normal (top of the hood, shoulder caps)
       projected up shrinks toward zero — the frame's pole, where
       any up-based rule must give out. Switching to a fallback
       axis at a hard threshold (the previous code) made the frame
       SNAP by up to ~170° between neighbouring drag points near
       the pole. Here the projected direction rules wherever it
       has any length at all, and a garment-back term fades in
       only inside the last ~2° around the exact pole, weighted
       below the projected term everywhere else — so the frame is
       continuous at every point of the cloth a finger can reach,
       and bit-identical to the plain projected frame everywhere
       else. (Verified numerically against the old frame on swept
       paths over the pole: worst step 170° → 9°.)
    ============================================================ */
    var WORLD_UP = new THREE.Vector3(0, 1, 0), WORLD_BACK = new THREE.Vector3(0, 0, -1);
    function surfaceFrame(z) {
      // y: world up projected onto the surface (its length is the
      // sine of the normal's angle from vertical); x completes it.
      var y = WORLD_UP.clone().addScaledVector(z, -z.y);
      var s = Math.sqrt(Math.max(0, 1 - z.y * z.y));
      if (s < 0.04) {
        // The pole patch: garment-back projected onto the surface,
        // weighted to matter only where the projected up vanishes.
        var yb = WORLD_BACK.clone().addScaledVector(z, z.z);
        var m = (0.04 - s) / 0.04;
        y.addScaledVector(yb, m * m * 0.04);
        if (y.lengthSq() < 1e-12) y.copy(yb);
      }
      y.normalize();
      var x = new THREE.Vector3().crossVectors(y, z).normalize();
      return { x: x, y: new THREE.Vector3().crossVectors(z, x) };
    }
    function frameAxes(L) { // the print's unrotated tangent frame
      var f = surfaceFrame(L.nrm);
      return { x: f.x, y: f.y, z: L.nrm.clone() };
    }
    function rotatedAxes(L) { // frameAxes with the print's rotation applied
      var f = frameAxes(L);
      var r = L.rot * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
      return {
        x: f.x.clone().multiplyScalar(c).addScaledVector(f.y, s),
        y: f.y.clone().multiplyScalar(c).addScaledVector(f.x, -s),
        z: f.z
      };
    }
    function rebuildAllDecals() {
      state.layers.forEach(rebuildDecal);
      Object.keys(decalMeshes).forEach(function (id) {
        if (!state.layers.some(function (l) { return l.id === +id; })) {
          decalGroup.remove(decalMeshes[id]);
          decalMeshes[id].geometry.dispose();
          delete decalMeshes[id];
        }
      });
      Object.keys(hitQuads).forEach(function (id) {
        if (!state.layers.some(function (l) { return l.id === +id; })) {
          decalGroup.remove(hitQuads[id]);
          delete hitQuads[id];
        }
      });
      updateGizmo();
    }
    function rebuildDecal(L) {
      if (!active || !L.visible) {
        var gone = decalMeshes[L.id];
        if (gone) { decalGroup.remove(gone); gone.geometry.dispose(); delete decalMeshes[L.id]; }
        var goneQ = hitQuads[L.id];
        if (goneQ) { decalGroup.remove(goneQ); delete hitQuads[L.id]; }
        L._proj = null; L._projInv = null;
        return;
      }
      var w = L.size * 0.0019;
      var h = w / L.aspect;
      // Depth budget: the two panels of these shell garments sit
      // ~0.7 apart, so the box reaches at most 0.55 behind the
      // anchor — enough for the cloth to curve away under the whole
      // print (the art wraps instead of being sliced at the edges,
      // even on shoulders and sides with a large print) but never
      // far enough to touch the opposite panel — and 0.14 in front
      // of it, for folds and pocket fronts that rise toward the
      // projector. The sheet guard in buildDecalGeometry handles
      // every case the budget alone cannot: the opposite panel is
      // behind the front sheet, so the guard — not this cap — is
      // what keeps it out.
      var back = clamp(Math.max(w, h) * 0.55, 0.16, 0.55);
      var front = 0.14;
      var d = back + front;
      var ra = rotatedAxes(L);
      var origin = L.pos.clone().addScaledVector(ra.z, (front - back) / 2);
      var projector = new THREE.Matrix4().makeBasis(ra.x, ra.y, ra.z).setPosition(origin);
      var geo = buildDecalGeometry(active.region, projector, w, h, d, L.flip);
      if (!geo.getAttribute('position').count) {
        geo.dispose();
        // No cloth inside the box this frame (anchor crossing a seam
        // or a gap mid-drag): keep the previous mesh exactly as it
        // was instead of deleting the print out from under the user.
        if (decalMeshes[L.id]) return;
        L._proj = null; L._projInv = null;
        return;
      }
      var old = decalMeshes[L.id];
      if (old) { decalGroup.remove(old); old.geometry.dispose(); delete decalMeshes[L.id]; }
      var oldQ = hitQuads[L.id];
      if (oldQ) { decalGroup.remove(oldQ); delete hitQuads[L.id]; }
      if (!L.mat) {
        L.mat = new THREE.MeshStandardMaterial({
          map: L.tex, transparent: true, roughness: 0.9, metalness: 0,
          // Matte like ink in cloth: full environment reflection
          // made prints read as glossy stickers next to the fabric.
          envMapIntensity: 0.35,
          // DoubleSide: these models' winding is not consistent
          // (the fabric itself needs DoubleSide), and a FrontSide
          // print tears holes wherever a triangle winds inward.
          side: THREE.DoubleSide,
          polygonOffset: true, polygonOffsetFactor: -4, depthWrite: false
        });
      }
      L.mat.opacity = L.opacity;
      var mesh = new THREE.Mesh(geo, L.mat);
      // Prints receive the garment's shadows: without this a print
      // sitting in a shadowed fold (under the hood, in the armpit)
      // rendered at full brightness next to shaded cloth — the
      // pasted-on look of a sticker instead of ink in the fabric.
      mesh.receiveShadow = true;
      // Stacking is real: the top-listed print draws last (and sits a
      // hair higher), so it wins wherever two prints overlap on the
      // cloth. All prints share the same base lift; the per-layer
      // offset only separates their depth values.
      mesh.renderOrder = 20 + layerTopRank(L);
      mesh.position.copy(L.nrm).multiplyScalar(layerTopRank(L) * 0.0005);
      mesh.frustumCulled = false;
      mesh.userData.layerId = L.id;
      decalGroup.add(mesh);
      decalMeshes[L.id] = mesh;
      // Grab quad: the print's full rectangle, hovering a hair above
      // the cloth in the projector frame.
      var quad = new THREE.Mesh(quadGeo, hitMat);
      quad.matrixAutoUpdate = false;
      quad.matrix.copy(projector)
        .multiply(new THREE.Matrix4().makeTranslation(0, 0, 0.015))
        .multiply(new THREE.Matrix4().makeScale(w, h, 1));
      quad.frustumCulled = false;
      quad.userData.layerId = L.id;
      decalGroup.add(quad);
      hitQuads[L.id] = quad;
      L._proj = projector;
      L._projInv = new THREE.Matrix4().copy(projector).invert();
    }

    /* Snap a layer's anchor back onto the cloth along its own normal
       (used after garment switches and slider nudges). Falls back to
       a straight Z pick from the layer's side, then to chest center. */
    function resnapLayer(L) {
      if (!active) return;
      var hit = pickSurfaceFrom(L.pos.clone().addScaledVector(L.nrm, 1.5), L.nrm.clone().negate(), 3.2);
      if (!hit) {
        var back = L.side === 'back';
        hit = pickSurfaceFrom(
          new THREE.Vector3(clamp(L.pos.x, active.bounds.minX + 0.05, active.bounds.maxX - 0.05), clamp(L.pos.y, 0.05, active.bounds.maxY - 0.02), back ? -6 : 6),
          new THREE.Vector3(0, 0, back ? 1 : -1), 13);
      }
      if (hit) { L.pos.copy(hit.point); L.nrm.copy(hit.normal); }
      // Keep the Front/Back label honest: a re-snap onto a different
      // garment can land the anchor on the other side of the cloth.
      if (L.nrm.z < -0.35) L.side = 'back';
      else if (L.nrm.z > 0.35) L.side = 'front';
    }
    function placeAt(L, side) {
      if (!active) return;
      var back = side === 'back';
      var hit = pickSurfaceFrom(new THREE.Vector3(0, active.chestY, back ? -6 : 6), new THREE.Vector3(0, 0, back ? 1 : -1), 13);
      if (hit) { L.pos.copy(hit.point); L.nrm.copy(hit.normal); }
      L.side = side;
    }
    function nudgeLayer(L, dx, dy) {
      if (!dx && !dy) return;
      var cand = L.pos.clone(); cand.x += dx; cand.y += dy;
      var hit = active ? pickSurfaceFrom(cand.clone().addScaledVector(L.nrm, 1.5), L.nrm.clone().negate(), 3.2) : null;
      // No cloth under the target: keep the last good anchor rather
      // than sinking the print into (or floating it off) the garment.
      if (hit) { L.pos.copy(hit.point); L.nrm.copy(hit.normal); }
      scheduleDecalFor(L);
    }

    /* ============================================================
       DIRECT MANIPULATION — drag the print on the garment itself.
       Capture-phase pointerdown on the stage runs before
       OrbitControls sees the event: a hit on a handle or a print
       claims the gesture (and stops the camera); a miss falls
       through to orbit/zoom as usual. Moving is true surface
       tracking: every move raycasts the garment (BVH), and the
       exact point of the print the user grabbed stays under the
       pointer — around curves, onto sleeves, anywhere — while the
       print stays put when the pointer leaves the cloth.
    ============================================================ */
    var raycaster = new THREE.Raycaster();
    var drag = null;   // {mode, layer, pointerId, grabU, grabV, frameProj, startSize, startRot, startDist, startAng}
    var clickCand = null; // canvas press that hit no print: if it ends as a click, it deselects
    var hintDismissed = false;
    // The hint is about dragging prints: it shows only while at least one print
    // exists, hides once the user presses the canvas, and returns when a new print is added.
    function updateDragHint() {
      var h = $('dragHint');
      if (h) h.style.opacity = (state.layers.length && !hintDismissed) ? '' : '0';
    }
    var edSync = null; // editor slider sync closure for the selected layer
    var tmpQ = new THREE.Quaternion(), tmpV = new THREE.Vector3();

    function pointerRay(e) {
      var rect = canvas.getBoundingClientRect();
      var nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      var ny = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera({ x: nx, y: ny }, camera);
      return raycaster.ray;
    }
    function pointerLocalRay(e) {
      var inv = new THREE.Matrix4().copy(garmentGroup.matrixWorld).invert();
      return pointerRay(e).clone().applyMatrix4(inv);
    }
    function pickSurface(e) {
      var lr = pointerLocalRay(e);
      return pickSurfaceFrom(lr.origin, lr.direction, 30);
    }
    function worldNormal(L) {
      garmentGroup.getWorldQuaternion(tmpQ);
      return L.nrm.clone().applyQuaternion(tmpQ);
    }
    function facingCamera(L) {
      if (!L || !L.nrm) return false;
      camera.getWorldDirection(tmpV);
      return worldNormal(L).dot(tmpV) < -0.02;
    }
    // Pointer position on a projector frame's plane (z = 0), in
    // frame-local units — exact math for scale/rotate drags. The
    // frame is passed in (never read live from the layer), because
    // measuring against the frame that the drag itself is rotating
    // feeds the gesture back into itself: rotation used to advance
    // at half speed and jitter. Drags measure against the frame as
    // it was when the gesture started.
    function rayToProjLocal(ray, proj) {
      var m = new THREE.Matrix4().multiplyMatrices(garmentGroup.matrixWorld, proj).invert();
      var lr = ray.clone().applyMatrix4(m);
      if (Math.abs(lr.direction.z) < 1e-6) return null;
      var t = -lr.origin.z / lr.direction.z;
      if (t < 0) return null;
      return lr.origin.addScaledVector(lr.direction, t);
    }
    function startDrag(e) {
      if (!active) return false;
      if (drag) {
        // A second finger landing mid-drag (the start of a pinch):
        // end the print drag, but still claim this press — handing
        // OrbitControls a pointerdown whose partner press it never
        // saw made the camera jump.
        if (e.pointerId !== drag.pointerId) endDrag();
        return true;
      }
      var ray = pointerRay(e);
      var L = getLayer(state.selectedId);
      // 1) gizmo handles of the selected print
      if (L && L.visible && L._proj && facingCamera(L) && gizmoParts.proxies.length) {
        gizmo.updateWorldMatrix(true, true);
        var hits = raycaster.intersectObjects(gizmoParts.proxies, false);
        if (hits.length) {
          var frameProj = L._proj.clone();
          var p0 = rayToProjLocal(ray, frameProj);
          drag = {
            mode: hits[0].object.userData.gizmoKind, layer: L, pointerId: e.pointerId,
            frameProj: frameProj,
            startSize: L.size, startRot: L.rot,
            startDist: p0 ? Math.max(0.08, Math.hypot(p0.x, p0.y)) : null,
            startAng: p0 ? Math.atan2(p0.y, p0.x) : null
          };
          return true;
        }
      }
      // 2) any facing print — via its grab quad only. The quad covers
      // the print's whole rectangle, and raycasting it is O(1); the
      // clipped artwork mesh (tens of thousands of triangles, tested
      // one by one by three.js' raycast) is deliberately NOT in the
      // pick list — testing it on every pointer event was a steady
      // source of drag and hover jank.
      var pickList = [];
      state.layers.forEach(function (l) {
        if (!l.visible || !facingCamera(l)) return;
        if (hitQuads[l.id]) pickList.push(hitQuads[l.id]);
      });
      if (pickList.length) {
        var dhits = raycaster.intersectObjects(pickList, false);
        if (dhits.length) {
          var hitL = getLayer(dhits[0].object.userData.layerId);
          if (hitL) {
            if (state.selectedId !== hitL.id) { state.selectedId = hitL.id; renderLayers(); }
            var pick = pickSurface(e);
            var grabPoint = pick ? pick.point : garmentGroup.worldToLocal(dhits[0].point.clone());
            // Remember WHERE inside the print the user grabbed, in
            // the print's own coordinates. A raw garment-space offset
            // goes wrong the moment the surface curves: the anchor
            // would sink into the cloth on one side of a fold and
            // float off it on the other, tearing the artwork.
            var ra = rotatedAxes(hitL);
            var rel = grabPoint.clone().sub(hitL.pos);
            drag = {
              mode: 'move', layer: hitL, pointerId: e.pointerId,
              grabU: rel.dot(ra.x), grabV: rel.dot(ra.y)
            };
            return true;
          }
        }
      }
      return false;
    }
    function moveDrag(e) {
      if (!drag) return;
      var L = drag.layer;
      if (drag.mode === 'move') {
        var pick = pickSurface(e);
        if (!pick) return; // pointer off the cloth: the print stays where it is
        // The grabbed point of the print stays under the pointer:
        // rebuild the print's frame on the surface under the pointer
        // (derived from garment up, so it cannot twist), step back from
        // the pointer by the grab offset within that frame, then
        // land the anchor exactly on the cloth along the CURRENT
        // normal — never the stale one, never off-surface.
        var fr = surfaceFrame(pick.normal);
        var x0 = fr.x, y0 = fr.y;
        var rr = L.rot * Math.PI / 180, rc = Math.cos(rr), rs = Math.sin(rr);
        var xr = x0.clone().multiplyScalar(rc).addScaledVector(y0, rs);
        var yr = y0.clone().multiplyScalar(rc).addScaledVector(x0, -rs);
        var anchor = pick.point.clone().addScaledVector(xr, -drag.grabU).addScaledVector(yr, -drag.grabV);
        // Generous snap search: start well off the surface and look
        // well past it, so the anchor still lands on cloth when the
        // grabbed point sits near a rim, a fold or a gap edge —
        // a tight search made the print freeze mid-drag there even
        // though the pointer was still on the garment.
        var snap = pickSurfaceFrom(anchor.clone().addScaledVector(pick.normal, 0.9), pick.normal.clone().negate(), 2.2);
        if (snap) {
          L.pos.copy(snap.point); L.nrm.copy(snap.normal);
        } else {
          // The offset anchor hangs over a gap (armpit, between
          // sleeve and torso, past a rim): keep following the
          // pointer anyway — cast from the camera through the
          // anchor's screen position and land on the first cloth
          // along that ray, instead of freezing the print at its
          // last good anchor while the pointer is still on cloth.
          var aw = anchor.clone().applyMatrix4(garmentGroup.matrixWorld);
          var inFront = aw.clone().applyMatrix4(camera.matrixWorldInverse).z < -0.1;
          if (inFront) {
            var ndc = aw.project(camera);
            raycaster.setFromCamera({ x: ndc.x, y: ndc.y }, camera);
            var lr2 = raycaster.ray.clone().applyMatrix4(new THREE.Matrix4().copy(garmentGroup.matrixWorld).invert());
            var hit2 = pickSurfaceFrom(lr2.origin, lr2.direction, 30);
            if (hit2) { L.pos.copy(hit2.point); L.nrm.copy(hit2.normal); }
          }
        }
        // No cloth under the offset anchor or its camera ray
        // (pointer past the silhouette): keep the last good anchor.
      } else {
        var p = rayToProjLocal(pointerRay(e), drag.frameProj);
        if (!p) return;
        if (drag.startAng === null) {
          // The grab ray ran parallel to the print plane at press
          // time, so there was no start angle/radius to measure.
          // Take them from the first readable move instead of
          // measuring against a made-up zero — measuring against a
          // fake zero made scale and rotation jump on the first move.
          drag.startAng = Math.atan2(p.y, p.x);
          drag.startDist = Math.max(0.08, Math.hypot(p.x, p.y));
          drag.startSize = L.size; drag.startRot = L.rot;
          return;
        }
        if (drag.mode === 'scale') {
          var dist = Math.max(0.03, Math.hypot(p.x, p.y));
          L.size = Math.round(clamp(drag.startSize * (dist / drag.startDist), 60, 820));
        } else { // rotate
          var ang = Math.atan2(p.y, p.x);
          var deg = drag.startRot + (ang - drag.startAng) * 180 / Math.PI;
          while (deg > 180) deg -= 360;
          while (deg < -180) deg += 360;
          L.rot = Math.round(deg);
        }
      }
      scheduleDecalFor(L);
      if (edSync) edSync();
    }
    function endDrag(e) {
      if (!drag) return;
      // Only the pointer that owns the drag may end it — a second
      // finger lifting mid-gesture must not kill the first one's drag.
      if (e && e.pointerId !== undefined && e.pointerId !== drag.pointerId) return;
      // Apply the latest coalesced move before ending: pointerup can
      // beat the queued animation frame, and dropping that final
      // move left the print a step behind the finger on release.
      if (dragMovePos) { var lastPos = dragMovePos; dragMovePos = null; moveDrag(lastPos); }
      var L = drag.layer;
      // Keep the Front/Back label honest after a drag around the garment.
      if (L.nrm.z < -0.35) L.side = 'back';
      else if (L.nrm.z > 0.35) L.side = 'front';
      drag = null;
      controls.enabled = true;
      canvas.style.cursor = '';
      renderLayers(); // refresh size/position readouts in the list + editor
      // renderLayers rebuilds the list DOM: hand focus back to the
      // dragged print's row, or a keyboard user loses their place
      // after every canvas drag.
      var rowMain = document.querySelector('[data-lid="' + L.id + '"] .layer-main');
      if (rowMain) rowMain.focus({ preventScroll: true });
    }
    stage.addEventListener('pointerdown', function (e) {
      if (e.target !== canvas) return; // presses on stage buttons stay button presses
      hintDismissed = true; updateDragHint();
      if (e.button !== undefined && e.button !== 0) return;
      if (startDrag(e)) {
        e.stopPropagation();
        e.preventDefault();
        // startDrag can also return true with no drag started (it
        // ended someone else's drag for a second finger) — only a
        // live drag disables the camera and captures the pointer.
        if (drag) {
          controls.enabled = false;
          try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* capture is a nicety */ }
          canvas.style.cursor = drag.mode === 'move' ? 'grabbing' : 'pointer';
        }
      } else {
        // A press that hits no print: remember it — if it ends as a
        // click (barely moved) rather than an orbit drag, it
        // deselects the current print.
        clickCand = { id: e.pointerId, x: e.clientX, y: e.clientY };
      }
    }, true);
    // Drag moves are coalesced to one per animation frame, using the
    // pointer's latest position. Raw pointermove can fire several
    // times per frame; running the full surface tracking (two BVH
    // raycasts plus a decal re-clip) for every stale event built a
    // backlog that made drags lag behind the finger and judder.
    var dragMovePos = null, dragMoveQueued = false;
    window.addEventListener('pointermove', function (e) {
      if (!drag) return;
      dragMovePos = { clientX: e.clientX, clientY: e.clientY };
      if (dragMoveQueued) return;
      dragMoveQueued = true;
      requestAnimationFrame(function () {
        dragMoveQueued = false;
        if (drag && dragMovePos) moveDrag(dragMovePos);
        dragMovePos = null;
      });
    }, { passive: true });
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
    // Deselect: a click on empty stage (press + release, barely
    // moved — an orbit drag travels far further) clears the
    // selection, and so does Esc. Until now a selected print could
    // only be deselected by selecting another print.
    window.addEventListener('pointerup', function (e) {
      if (!clickCand || e.pointerId !== clickCand.id) return;
      var moved = Math.hypot(e.clientX - clickCand.x, e.clientY - clickCand.y);
      clickCand = null;
      if (moved < 7 && state.selectedId !== null) { state.selectedId = null; renderLayers(); }
    });
    window.addEventListener('pointercancel', function () { clickCand = null; });
    window.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      // Esc mid-drag ends the gesture; only a free-standing Esc deselects.
      if (drag) { endDrag(); return; }
      if (state.selectedId !== null) { state.selectedId = null; renderLayers(); }
    });

    // Keyboard camera: the canvas is focusable, arrow keys orbit / tilt, + / - zoom.
    // A preset flight ends, as with a pointer grab, because the camera has left the preset.
    canvas.setAttribute('tabindex', '0');
    canvas.addEventListener('keydown', function (e) {
      if (!active) return;
      var off = camera.position.clone().sub(controls.target);
      var step = (e.shiftKey ? 0.24 : 0.12);
      var handled = true;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        off.applyAxisAngle(new THREE.Vector3(0, 1, 0), e.key === 'ArrowLeft' ? step : -step);
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        var axis = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 0);
        var tilt = off.clone().applyAxisAngle(axis, e.key === 'ArrowUp' ? -step * 0.6 : step * 0.6);
        var polar = Math.acos(clamp(tilt.clone().normalize().y, -1, 1));
        if (polar < controls.minPolarAngle || polar > controls.maxPolarAngle) return;
        off.copy(tilt);
      } else if (e.key === '+' || e.key === '=') {
        off.multiplyScalar(0.9);
      } else if (e.key === '-' || e.key === '_') {
        off.multiplyScalar(1.1);
      } else handled = false;
      if (!handled) return;
      e.preventDefault();
      off.setLength(clamp(off.length(), controls.minDistance, controls.maxDistance));
      camera.position.copy(controls.target).add(off);
      camera.lookAt(controls.target);
      camAnim = null;
      setActiveView(null);
    });

    // Hover feedback: a "move" cursor over any grabbable print.
    var hoverQueued = false;
    canvas.addEventListener('pointermove', function (e) {
      if (drag || e.pointerType !== 'mouse' || hoverQueued || !active) return;
      hoverQueued = true;
      requestAnimationFrame(function () {
        hoverQueued = false;
        if (drag) return;
        var ray = pointerRay(e);
        var list = [];
        var L = getLayer(state.selectedId);
        if (L && L.visible && facingCamera(L)) list = list.concat(gizmoParts.proxies);
        state.layers.forEach(function (l) {
          if (!l.visible || !facingCamera(l)) return;
          if (hitQuads[l.id]) list.push(hitQuads[l.id]);
        });
        canvas.style.cursor = list.length && raycaster.intersectObjects(list, false).length ? 'move' : '';
      });
    });

    /* ============================================================
       RENDER LOOP
    ============================================================ */
    function resize() {
      var w = stage.clientWidth, h = stage.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h; camera.updateProjectionMatrix();
    }
    new ResizeObserver(resize).observe(stage);
    resize();

    // Portrait stages need the camera further back or wide garments clip at the
    // sides — but only as far as the garment on stage actually needs.
    function frameDist() {
      var a = stage.clientWidth / Math.max(1, stage.clientHeight);
      // A short, wide stage (landscape phone) fits the garment by height instead:
      // at the standard distance it filled barely half the stage.
      if (stage.clientHeight < 340 && a > 1.3) return 3.9;
      if (a >= 1) return 6.1;
      var w = active ? (active.bounds.maxX - active.bounds.minX) : 3.1;
      // Fit the garment's width with a small margin at this aspect
      // (vertical FOV 38°), never closer than the height fit.
      var dW = (w / 0.85) / (2 * Math.tan(19 * Math.PI / 180) * a);
      return Math.max(6.1, Math.min(dW, 12));
    }
    var camAnim = null;
    function flyTo(azimuthDeg) {
      var az = azimuthDeg * Math.PI / 180;
      var dist = frameDist();
      var from = camera.position.clone();
      var to = new THREE.Vector3(Math.sin(az) * dist, 2.05, Math.cos(az) * dist);
      camAnim = { from: from, to: to, start: performance.now(), dur: 650 };
    }
    // Start framed exactly like the ¾ view button (38°), at the aspect-aware
    // distance — the highlighted preset and the actual camera must agree.
    (function () {
      var d0 = frameDist(), az0 = 38 * Math.PI / 180;
      camera.position.set(Math.sin(az0) * d0, 2.1, Math.cos(az0) * d0);
    })();
    var motionMq = window.matchMedia('(prefers-reduced-motion: reduce)');
    var reduceMotion = motionMq.matches;
    if (motionMq.addEventListener) motionMq.addEventListener('change', function (e) { reduceMotion = e.matches; });
    function loop(now) {
      requestAnimationFrame(loop);
      try {
        if (camAnim) {
          var k = Math.min(1, (now - camAnim.start) / camAnim.dur);
          var e = 1 - Math.pow(1 - k, 3);
          camera.position.lerpVectors(camAnim.from, camAnim.to, e);
          if (k >= 1) camAnim = null;
        }
        if (!reduceMotion && !lowPower && !drag) {
          garmentGroup.position.y = Math.sin(now * 0.0011) * 0.016; // gentle idle float
          garmentGroup.rotation.z = Math.sin(now * 0.0007) * 0.004;
        }
        // Gizmo follows the selected print; it is visible exactly when
        // that print's side of the garment faces the camera.
        var sel = getLayer(state.selectedId);
        var show = !!(sel && sel.visible && sel._proj && decalMeshes[sel.id] && facingCamera(sel));
        gizmo.visible = show;
        if (show) gizmo.matrix.copy(sel._proj);
        controls.autoRotate = state.autoSpin && !camAnim && !drag;
        controls.update();
        renderer.render(scene, camera);
        loopErrShown = false;
      } catch (err) {
        if (!loopErrShown) { loopErrShown = true; showError('Render error: ' + err.message); }
      }
    }
    var loopErrShown = false;
    requestAnimationFrame(loop);

    /* ============================================================
       UI WIRING
    ============================================================ */
    function applyColor() {
      fabricMat.color.set(state.color.hex);
      $('colorName').textContent = state.color.name;
      $('colorHex').textContent = state.color.hex;
    }

    /* --- garment cards --- */
    var gGrid = $('garmentGrid');
    // One place owns the cards' selected state (class + aria-pressed,
    // like the view bar), so a failed load can restore it exactly.
    function markGarmentCards() {
      gGrid.querySelectorAll('.gcard').forEach(function (c) {
        var on = c.dataset.garment === state.garment;
        c.classList.toggle('on', on);
        c.setAttribute('aria-pressed', String(on));
        // A card claims its garment only once it is on stage: while the 7–14 MB
        // file is still loading, the requested card reads as loading instead.
        c.classList.toggle('busy', on && activeKey !== c.dataset.garment);
      });
    }
    Object.keys(GARMENTS).forEach(function (key) {
      var cfg = GARMENTS[key];
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'gcard' + (key === state.garment ? ' on' : '');
      b.dataset.garment = key;
      b.setAttribute('aria-pressed', String(key === state.garment));
      b.innerHTML = '<span class="gname">' + cfg.name + '</span><span class="gsub">' + cfg.sub + '</span>';
      b.addEventListener('click', function () {
        // state.garment is the requested garment, so re-clicking its card mid-load
        // is a no-op; but a failed garment's card must still retry on click.
        if (state.garment === key && activeKey === key) return;
        loadGarment(key);
        markGarmentCards();
      });
      gGrid.appendChild(b);
    });

    /* --- color swatches --- */
    var swWrap = $('swatches');
    function clearSwatches() {
      swWrap.querySelectorAll('.sw, .sw-disc').forEach(function (s) {
        s.classList.remove('on');
        if (s.classList.contains('sw')) s.setAttribute('aria-pressed', 'false');
      });
    }
    COLORS.forEach(function (c) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'sw' + (c.hex === state.color.hex ? ' on' : '');
      b.style.background = c.hex; b.title = c.name; b.setAttribute('aria-label', 'Fabric color ' + c.name);
      b.setAttribute('aria-pressed', String(c.hex === state.color.hex));
      b.addEventListener('click', function () {
        closePicker(false);
        state.color = c;
        clearSwatches();
        b.classList.add('on');
        b.setAttribute('aria-pressed', 'true');
        applyColor();
      });
      swWrap.appendChild(b);
    });
    // The custom slot keeps its own value instead of mirroring the active preset
    // (which made it a duplicate of whatever was picked), and carries a "+" badge.
    var customHex = '#7c5cff';
    var customDisc = document.createElement('span');
    customDisc.className = 'sw-disc'; customDisc.setAttribute('aria-hidden', 'true');
    customDisc.style.background = customHex;
    var customPlus = document.createElement('span');
    customPlus.className = 'sw-plus'; customPlus.textContent = '+'; customPlus.setAttribute('aria-hidden', 'true');
    var customBtn = document.createElement('button');
    customBtn.type = 'button'; customBtn.className = 'sw-custom';
    customBtn.setAttribute('aria-label', 'Custom fabric color');
    customBtn.setAttribute('aria-haspopup', 'true'); customBtn.setAttribute('aria-expanded', 'false');
    customBtn.appendChild(customDisc); customBtn.appendChild(customPlus);
    swWrap.appendChild(customBtn);

    /* --- custom color picker --- */
    // Android's native color input only offers a preset list; desktop opens
    // a full palette. This picker is built in the page, so every device gets
    // the same gradient + hue + RGB chooser.
    function hexToRgb(hex) {
      var n = parseInt(hex.slice(1), 16);
      return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
    }
    function rgbToHex(r, g, b) {
      function p(x) { var s = Math.round(x).toString(16); return s.length < 2 ? '0' + s : s; }
      return '#' + p(r) + p(g) + p(b);
    }
    function hsvToRgb(h, s, v) {
      var c = v * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = v - c, r, g, b;
      if (h < 60) { r = c; g = x; b = 0; } else if (h < 120) { r = x; g = c; b = 0; }
      else if (h < 180) { r = 0; g = c; b = x; } else if (h < 240) { r = 0; g = x; b = c; }
      else if (h < 300) { r = x; g = 0; b = c; } else { r = c; g = 0; b = x; }
      return { r: (r + m) * 255, g: (g + m) * 255, b: (b + m) * 255 };
    }
    function rgbToHsv(r, g, b) {
      r /= 255; g /= 255; b /= 255;
      var mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, h = 0;
      if (d) {
        if (mx === r) h = ((g - b) / d) % 6;
        else if (mx === g) h = (b - r) / d + 2;
        else h = (r - g) / d + 4;
        h *= 60; if (h < 0) h += 360;
      }
      return { h: h, s: mx ? d / mx : 0, v: mx };
    }
    var customHSV = rgbToHsv(124, 92, 255);
    var pickerPrev = null;
    var pickerEl = document.createElement('div');
    pickerEl.className = 'cpick'; pickerEl.hidden = true;
    pickerEl.innerHTML =
      '<div class="cpick-head"><span>Custom color</span>' +
      '<button type="button" class="cpick-x" aria-label="Close color picker">×</button></div>' +
      '<div class="sv" tabindex="0" role="slider" aria-label="Color shade" aria-valuetext=""></div>' +
      '<input type="range" class="hue" min="0" max="360" step="1" value="258" aria-label="Hue">' +
      '<div class="cpick-fields">' +
      '<span class="cpick-prev" aria-hidden="true"></span>' +
      '<label class="f-hex">Hex<input type="text" class="hex" value="#7c5cff" maxlength="7" spellcheck="false" aria-label="Hex color"></label>' +
      '<label class="f-num">R<input type="number" class="ch-r" min="0" max="255" aria-label="Red"></label>' +
      '<label class="f-num">G<input type="number" class="ch-g" min="0" max="255" aria-label="Green"></label>' +
      '<label class="f-num">B<input type="number" class="ch-b" min="0" max="255" aria-label="Blue"></label>' +
      '</div>' +
      '<div class="cpick-actions">' +
      '<button type="button" class="btn ghost cpick-cancel">Cancel</button>' +
      '<button type="button" class="btn accent cpick-done">Done</button></div>';
    swWrap.closest('section').appendChild(pickerEl);
    var svEl = pickerEl.querySelector('.sv');
    var knobEl = document.createElement('span');
    knobEl.className = 'sv-knob'; knobEl.setAttribute('aria-hidden', 'true');
    svEl.appendChild(knobEl);
    var hueEl = pickerEl.querySelector('.hue');
    var hexEl = pickerEl.querySelector('.hex');
    var rEl = pickerEl.querySelector('.ch-r');
    var gEl = pickerEl.querySelector('.ch-g');
    var bEl = pickerEl.querySelector('.ch-b');
    var prevEl = pickerEl.querySelector('.cpick-prev');
    function currentHex() {
      var rgb = hsvToRgb(customHSV.h, customHSV.s, customHSV.v);
      return rgbToHex(rgb.r, rgb.g, rgb.b);
    }
    function applyCustom(hex) {
      state.color = { name: 'Custom', hex: hex };
      customHex = hex;
      clearSwatches();
      customDisc.style.background = hex;
      customDisc.classList.add('on');
      applyColor();
    }
    function syncPicker() {
      var hex = currentHex();
      var rgb = hexToRgb(hex);
      svEl.style.background =
        'linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, transparent), hsl(' + Math.round(customHSV.h) + ', 100%, 50%)';
      knobEl.style.left = (customHSV.s * 100) + '%';
      knobEl.style.top = ((1 - customHSV.v) * 100) + '%';
      svEl.setAttribute('aria-valuetext', hex);
      hueEl.value = String(Math.round(customHSV.h));
      hexEl.value = hex;
      rEl.value = String(rgb.r); gEl.value = String(rgb.g); bEl.value = String(rgb.b);
      prevEl.style.background = hex;
    }
    function openPicker() {
      pickerPrev = state.color;
      var start = hexToRgb(state.color.name === 'Custom' ? state.color.hex : customHex);
      customHSV = rgbToHsv(start.r, start.g, start.b);
      pickerEl.hidden = false;
      customBtn.setAttribute('aria-expanded', 'true');
      syncPicker();
      svEl.focus({ preventScroll: true });
      pickerEl.scrollIntoView({ block: 'nearest' });
      // Same sticky-stage trap as the editor: 'nearest' can park the
      // picker's header underneath the stage on phones — nudge it clear.
      if (getComputedStyle(stage).position === 'sticky') {
        var under = stage.getBoundingClientRect().bottom + 12 - pickerEl.getBoundingClientRect().top;
        if (under > 0) window.scrollBy(0, -under);
      }
    }
    function closePicker(restore) {
      if (!pickerEl || pickerEl.hidden) return;
      pickerEl.hidden = true;
      customBtn.setAttribute('aria-expanded', 'false');
      if (restore && pickerPrev) {
        state.color = pickerPrev;
        clearSwatches();
        if (pickerPrev.name === 'Custom') {
          customHex = pickerPrev.hex;
          customDisc.style.background = pickerPrev.hex;
          customDisc.classList.add('on');
        } else {
          swWrap.querySelectorAll('.sw').forEach(function (b) {
            if (b.title === pickerPrev.name) { b.classList.add('on'); b.setAttribute('aria-pressed', 'true'); }
          });
        }
        applyColor();
      }
      pickerPrev = null;
    }
    function svFromEvent(e) {
      var r = svEl.getBoundingClientRect();
      customHSV.s = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      customHSV.v = 1 - Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
      syncPicker();
      applyCustom(currentHex());
    }
    svEl.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      svEl.setPointerCapture(e.pointerId);
      svFromEvent(e);
    });
    svEl.addEventListener('pointermove', function (e) { if (e.buttons) svFromEvent(e); });
    svEl.addEventListener('keydown', function (e) {
      var step = 0.05, used = true;
      if (e.key === 'ArrowLeft') customHSV.s = Math.max(0, customHSV.s - step);
      else if (e.key === 'ArrowRight') customHSV.s = Math.min(1, customHSV.s + step);
      else if (e.key === 'ArrowUp') customHSV.v = Math.min(1, customHSV.v + step);
      else if (e.key === 'ArrowDown') customHSV.v = Math.max(0, customHSV.v - step);
      else used = false;
      if (used) { e.preventDefault(); syncPicker(); applyCustom(currentHex()); }
    });
    hueEl.addEventListener('input', function () {
      customHSV.h = Number(hueEl.value);
      syncPicker();
      applyCustom(currentHex());
    });
    hexEl.addEventListener('change', function () {
      var m = /^#?([0-9a-fA-F]{6})$/.exec(hexEl.value.trim());
      if (!m) { syncPicker(); return; }
      var c = hexToRgb('#' + m[1]);
      customHSV = rgbToHsv(c.r, c.g, c.b);
      syncPicker();
      applyCustom('#' + m[1].toLowerCase());
    });
    function rgbField(el) {
      el.addEventListener('change', function () {
        var r = Math.min(255, Math.max(0, Number(rEl.value) || 0));
        var g = Math.min(255, Math.max(0, Number(gEl.value) || 0));
        var b = Math.min(255, Math.max(0, Number(bEl.value) || 0));
        customHSV = rgbToHsv(r, g, b);
        syncPicker();
        applyCustom(rgbToHex(r, g, b));
      });
    }
    rgbField(rEl); rgbField(gEl); rgbField(bEl);
    pickerEl.querySelector('.cpick-done').addEventListener('click', function () { closePicker(false); });
    pickerEl.querySelector('.cpick-cancel').addEventListener('click', function () { closePicker(true); });
    pickerEl.querySelector('.cpick-x').addEventListener('click', function () { closePicker(true); });
    pickerEl.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.stopPropagation(); closePicker(true); }
    });
    customBtn.addEventListener('click', function () {
      if (pickerEl.hidden) openPicker(); else closePicker(true);
    });

    /* --- layers --- */
    function makeTexture(source) {
      var tex = new THREE.CanvasTexture(source);
      tex.colorSpace = THREE.SRGBColorSpace;
      // Full anisotropic filtering: on curved cloth the print is mostly seen at
      // grazing angles, where low anisotropy smears the art.
      tex.anisotropy = Math.min(16, renderer.capabilities.getMaxAnisotropy());
      tex.generateMipmaps = true;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      return tex;
    }
    function addLayer(partial, quiet) {
      var L = Object.assign({
        id: ++layerSeq, name: 'Artwork',
        side: 'front',
        pos: new THREE.Vector3(0, active ? active.chestY : 1.31, 0.4),
        nrm: new THREE.Vector3(0, 0, 1),
        size: 330, rot: 0, opacity: 1, flip: false, visible: true,
        mat: null, _proj: null, _projInv: null
      }, partial);
      if (partial.pos) L.pos = partial.pos.clone();
      if (partial.nrm) L.nrm = partial.nrm.clone();
      if (!partial.pos && active) {
        placeAt(L, 'front');
        // A fresh upload must not land exactly on top of the prints already there:
        // cascade it to a different chest quadrant (cycling), then re-snap onto the cloth.
        var cascade = [[0.14, -0.14], [-0.14, 0.14], [0.14, 0.14], [-0.14, -0.14]][state.layers.length % 4];
        L.pos.x += cascade[0]; L.pos.y += cascade[1];
        resnapLayer(L);
      }
      L.tex = makeTexture(L.source);
      // A new print goes to the top of the list — and the top of the
      // stack on the model (list order is layer order).
      state.layers.unshift(L);
      hintDismissed = false; updateDragHint();
      state.selectedId = L.id;
      scheduleDecals(); renderLayers();
      revealEditor();
      // quiet: a multi-file add toasts once for the whole batch
      // (in handleFiles) instead of once per file.
      if (!quiet) toast(L.name + ' added — drag it right on the garment to place it anywhere.');
      return L;
    }
    function getLayer(id) { return state.layers.find(function (l) { return l.id === id; }); }
    /* Layer order: the list order IS the stack order — the first row is
       the top layer on the model. Rank 0 is the bottom layer. */
    function layerTopRank(L) {
      return state.layers.length - 1 - state.layers.indexOf(L);
    }
    /* Refresh stacking on the meshes already on the model, without
       re-clipping any geometry: a reorder only changes draw order
       (renderOrder) and the hair of lift that separates the layers. */
    function applyLayerOrder() {
      state.layers.forEach(function (L) {
        var m = decalMeshes[L.id];
        if (!m) return;
        var r = layerTopRank(L);
        m.renderOrder = 20 + r;
        m.position.copy(L.nrm).multiplyScalar(r * 0.0005);
      });
    }
    function moveLayer(id, dir) { // dir -1 = up (toward the top of the list), +1 = down
      var idx = state.layers.findIndex(function (l) { return l.id === id; });
      var to = idx + dir;
      if (idx < 0 || to < 0 || to >= state.layers.length) return;
      var tmp = state.layers[idx]; state.layers[idx] = state.layers[to]; state.layers[to] = tmp;
      applyLayerOrder();
      renderLayers();
      // The row re-renders: hand focus back to the same move button
      // in its new place — or the row itself when that button is now
      // disabled at the end of the list.
      var act = dir < 0 ? 'up' : 'down';
      var btn = document.querySelector('[data-lid="' + id + '"] [data-act="' + act + '"]');
      if (btn && !btn.disabled) btn.focus();
      else {
        var main = document.querySelector('[data-lid="' + id + '"] .layer-main');
        if (main) main.focus();
      }
    }
    function removeLayer(id) {
      var L = getLayer(id);
      // If the print being removed is mid-drag, end the gesture first —
      // otherwise the drag would keep rebuilding a layer that is gone.
      if (drag && drag.layer && drag.layer.id === id) {
        drag = null; controls.enabled = true; canvas.style.cursor = '';
      }
      delete decalQueue[id];
      // Tear the print's scene objects down NOW. (Scheduling a rebuild
      // can never do this: the rebuild queue only visits layers still
      // in state.layers, so a removed print's mesh and grab quad used
      // to stay on the garment forever — the Remove button looked
      // broken because, on the model, it was.)
      var m = decalMeshes[id];
      if (m) { decalGroup.remove(m); m.geometry.dispose(); delete decalMeshes[id]; }
      var q = hitQuads[id];
      if (q) { decalGroup.remove(q); delete hitQuads[id]; }
      state.layers = state.layers.filter(function (l) { return l.id !== id; });
      if (L) { if (L.tex) L.tex.dispose(); if (L.mat) L.mat.dispose(); }
      if (state.selectedId === id) state.selectedId = state.layers.length ? state.layers[0].id : null;
      gizmoKey = '';
      applyLayerOrder();
      scheduleDecals(); renderLayers();
    }
    // When a print is selected its editor opens below the list — bring
    // it into view, or the panel can leave it entirely below the fold.
    // 'nearest' only scrolls when the editor is not already visible.
    function revealEditor() {
      var ed = document.querySelector('#editorMount .editor');
      if (!ed) return;
      ed.scrollIntoView({ block: 'nearest' });
      // Phones keep the stage stuck to the top: 'nearest' parks a tall
      // editor with its heading underneath it — nudge it clear.
      if (getComputedStyle(stage).position !== 'sticky') return;
      var under = stage.getBoundingClientRect().bottom + 12 - ed.getBoundingClientRect().top;
      if (under > 0) window.scrollBy(0, -under);
    }
    function renderLayers() {
      var list = $('layerList');
      list.innerHTML = '';
      updateDragHint();
      $('layerCount').textContent = state.layers.length === 0 ? 'None yet' : state.layers.length + (state.layers.length === 1 ? ' print' : ' prints');
      if (!state.layers.length) {
        list.innerHTML = '<div class="layer-empty">Nothing printed yet. Upload a logo above — it is projected onto the garment instantly, wrapping the fabric, and you can drag it anywhere on the cloth: chest, sleeves, hood, back.</div>';
        $('editorMount').innerHTML = '';
        edSync = null;
        updateGizmo();
        return;
      }
      state.layers.forEach(function (L, li) {
        var isFirst = li === 0, isLast = li === state.layers.length - 1;
        var row = document.createElement('div');
        row.className = 'layer' + (L.id === state.selectedId ? ' on' : '');
        row.setAttribute('data-lid', L.id);
        row.innerHTML =
          '<button type="button" class="layer-main" aria-label="Select print ' + escHtml(L.name) + '">' +
            '<span class="thumb"><img alt="" src="' + L.thumb + '"></span>' +
            '<span class="lmeta"><span class="lname">' + escHtml(L.name) + '</span>' +
            '<span class="lsub">' + L.side + ' · ' + Math.round(L.size / 3.3) + '%</span></span>' +
          '</button>' +
          '<span class="licons">' +
            '<button type="button" class="icon-btn" data-act="up" aria-label="Move print ' + escHtml(L.name) + ' up"' + (isFirst ? ' disabled' : '') + '>' +
              '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 14l6-6 6 6"/></svg>' +
            '</button>' +
            '<button type="button" class="icon-btn" data-act="down" aria-label="Move print ' + escHtml(L.name) + ' down"' + (isLast ? ' disabled' : '') + '>' +
              '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 10l6 6 6-6"/></svg>' +
            '</button>' +
            '<button type="button" class="icon-btn" data-act="vis" aria-label="Toggle visibility of ' + escHtml(L.name) + '" aria-pressed="' + L.visible + '">' +
              (L.visible
                ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z"/><circle cx="12" cy="12" r="2.6"/></svg>'
                : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 4l16 16M9.9 5.2A10.8 10.8 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 3.9M6 8A16.6 16.6 0 0 0 2 12s3.5 7 10 7c1.2 0 2.3-.2 3.3-.6"/></svg>') +
            '</button>' +
            '<button type="button" class="icon-btn danger" data-act="del" aria-label="Remove ' + escHtml(L.name) + '">' +
              '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13"/></svg>' +
            '</button>' +
          '</span>';
        row.querySelector('.layer-main').addEventListener('click', function () {
          // Clicking the selected print's row again deselects it.
          state.selectedId = state.selectedId === L.id ? null : L.id;
          renderLayers();
          // renderLayers rebuilds the list DOM: hand focus back to the same row,
          // or a keyboard user loses their place on every interaction.
          var m = document.querySelector('[data-lid="' + L.id + '"] .layer-main');
          if (m) m.focus({ preventScroll: true });
          // The editor opens below the list: bring it into view, or a laptop
          // user sees nothing change after selecting a print.
          if (state.selectedId === L.id) revealEditor();
        });
        row.querySelector('[data-act="vis"]').addEventListener('click', function () {
          L.visible = !L.visible; scheduleDecals(); renderLayers();
          var v = document.querySelector('[data-lid="' + L.id + '"] [data-act="vis"]');
          if (v) v.focus({ preventScroll: true });
        });
        row.querySelector('[data-act="up"]').addEventListener('click', function () { moveLayer(L.id, -1); });
        row.querySelector('[data-act="down"]').addEventListener('click', function () { moveLayer(L.id, 1); });
        row.querySelector('[data-act="del"]').addEventListener('click', function () {
          var idx = state.layers.indexOf(L);
          removeLayer(L.id); toast('Print removed.');
          // Focus the row that took this one's place (or the upload button when the
          // list is now empty) — never the void.
          var rows = document.querySelectorAll('#layerList .layer');
          var next = rows.length ? rows[Math.min(idx, rows.length - 1)].querySelector('.layer-main') : $('uploadBtn');
          if (next) next.focus({ preventScroll: true });
        });
        list.appendChild(row);
      });
      renderEditor();
      updateGizmo();
    }
    function renderEditor() {
      var mount = $('editorMount');
      var L = getLayer(state.selectedId);
      if (!L) { mount.innerHTML = ''; edSync = null; return; }
      var chestY = active ? active.chestY : 1.31;
      var b = active ? active.bounds : { minX: -1.5, maxX: 1.5, minY: 0, maxY: 2.05 };
      var xMin = Math.round(b.minX * 100), xMax = Math.round(b.maxX * 100);
      var yMin = Math.round((b.minY - chestY) * 100), yMax = Math.round((b.maxY - chestY) * 100);
      mount.innerHTML =
        '<div class="editor"><h3>Position — ' + escHtml(L.name) + '</h3>' +
        (L.visible ? '' : '<p class="tip">This print is hidden, so it is not on the garment right now. Use the eye button in its row to show it again.</p>') +
        '<p class="tip">Drag the print right on the garment: body to move it anywhere on the cloth, corners to resize, top handle to rotate. Sliders below do the same job precisely. Done, Esc, or a tap on empty space deselects it.</p>' +
        '<div class="ctl"><div class="ctl-head"><label for="ed-size">Size</label><output id="ed-size-o"></output></div>' +
        '<input type="range" id="ed-size" min="60" max="820" step="2"></div>' +
        '<div class="ctl"><div class="ctl-head"><label for="ed-x">Left / right</label><output id="ed-x-o"></output></div>' +
        '<input type="range" id="ed-x" min="' + xMin + '" max="' + xMax + '" step="1"></div>' +
        '<div class="ctl"><div class="ctl-head"><label for="ed-y">Up / down</label><output id="ed-y-o"></output></div>' +
        '<input type="range" id="ed-y" min="' + yMin + '" max="' + yMax + '" step="1"></div>' +
        '<div class="ctl"><div class="ctl-head"><label for="ed-rot">Rotation</label><output id="ed-rot-o"></output></div>' +
        '<input type="range" id="ed-rot" min="-180" max="180" step="1"></div>' +
        '<div class="ctl"><div class="ctl-head"><label for="ed-op">Opacity</label><output id="ed-op-o"></output></div>' +
        '<input type="range" id="ed-op" min="15" max="100" step="1"></div>' +
        '<div class="ctl"><div class="ctl-head"><span>Garment side</span></div>' +
        '<div class="seg" role="group" aria-label="Garment side">' +
        '<button type="button" data-side="front">Front</button><button type="button" data-side="back">Back</button></div></div>' +
        '<div class="editor-actions">' +
        '<button type="button" class="btn ghost" id="ed-flip">Flip ↔</button>' +
        '<button type="button" class="btn ghost" id="ed-dup">Duplicate</button>' +
        '<button type="button" class="btn ghost" id="ed-center">Re-center</button>' +
        '<button type="button" class="btn ghost" id="ed-done">Done</button>' +
        '</div></div>';
      var size = $('ed-size'), x = $('ed-x'), y = $('ed-y'), rot = $('ed-rot'), op = $('ed-op');
      function fmt(v) { return (v > 0 ? '+' : '') + v; }
      function sync() {
        // Keep the Front/Back label honest live, the same rule the drag end applies:
        // a slider nudge can carry a print around the side just as a drag can.
        if (L.nrm.z < -0.35) L.side = 'back';
        else if (L.nrm.z > 0.35) L.side = 'front';
        // The Flip button shows its state like the Front/Back segment does:
        // pressed when the print is flipped.
        var flipBtn = $('ed-flip');
        flipBtn.setAttribute('aria-pressed', String(L.flip));
        flipBtn.classList.toggle('on', L.flip);
        // The list row shows side + size too: update it in place instead of
        // leaving it stale until the next full render.
        var rowSub = document.querySelector('[data-lid="' + L.id + '"] .lsub');
        if (rowSub) rowSub.textContent = L.side + ' · ' + Math.round(L.size / 3.3) + '%';
        size.value = L.size;
        x.value = Math.round(L.pos.x * 100);
        y.value = Math.round((L.pos.y - chestY) * 100);
        rot.value = L.rot; op.value = Math.round(L.opacity * 100);
        $('ed-size-o').textContent = Math.round(L.size / 3.3) + '%';
        // Left/right and up/down read as a percentage of the garment's half-extent
        // in that axis (0% centred, ±100% at the edge), like the Size % does.
        var xDen = Math.max(Math.abs(xMin), Math.abs(xMax)) || 1;
        var yDen = Math.max(Math.abs(yMin), Math.abs(yMax)) || 1;
        $('ed-x-o').textContent = fmt(Math.round(Math.round(L.pos.x * 100) / xDen * 100)) + '%';
        $('ed-y-o').textContent = fmt(Math.round(Math.round((L.pos.y - chestY) * 100) / yDen * 100)) + '%';
        $('ed-rot-o').textContent = L.rot + '°';
        $('ed-op-o').textContent = Math.round(L.opacity * 100) + '%';
        mount.querySelectorAll('[data-side]').forEach(function (bb) {
          var on = bb.dataset.side === L.side;
          bb.classList.toggle('on', on);
          bb.setAttribute('aria-pressed', String(on));
        });
      }
      edSync = sync;
      size.addEventListener('input', function () { L.size = +size.value; sync(); scheduleDecalFor(L); });
      x.addEventListener('input', function () { nudgeLayer(L, +x.value / 100 - L.pos.x, 0); sync(); });
      y.addEventListener('input', function () { nudgeLayer(L, 0, chestY + (+y.value) / 100 - L.pos.y); sync(); });
      rot.addEventListener('input', function () { L.rot = +rot.value; sync(); scheduleDecalFor(L); });
      op.addEventListener('input', function () {
        L.opacity = +op.value / 100; sync();
        var m = decalMeshes[L.id]; if (m) m.material.opacity = L.opacity;
        if (L.mat) L.mat.opacity = L.opacity;
      });
      mount.querySelectorAll('[data-side]').forEach(function (bb) {
        bb.addEventListener('click', function () {
          placeAt(L, bb.dataset.side); sync(); scheduleDecalFor(L); renderLayers();
          setActiveView(bb.dataset.side);
          flyTo(bb.dataset.side === 'back' ? 180 : 0);
        });
      });
      $('ed-flip').addEventListener('click', function () { L.flip = !L.flip; sync(); scheduleDecalFor(L); });
      $('ed-dup').addEventListener('click', function () {
        // Own texture + material: sharing either would break the original when
        // one of the two prints is removed.
        var copy = addLayer({
          source: L.source, thumb: L.thumb, aspect: L.aspect, name: L.name + ' copy',
          side: L.side, pos: L.pos.clone().add(new THREE.Vector3(0.14, -0.14, 0)), nrm: L.nrm.clone(),
          size: L.size, rot: L.rot, opacity: L.opacity, flip: L.flip, visible: L.visible
        });
        resnapLayer(copy); scheduleDecals();
        // addLayer rendered the editor before the re-snap moved the copy onto the
        // cloth: render again so the sliders and list show where it actually landed.
        renderLayers();
      });
      $('ed-center').addEventListener('click', function () {
        placeAt(L, L.side); L.rot = 0; sync(); scheduleDecalFor(L); renderLayers();
      });
      $('ed-done').addEventListener('click', function () { state.selectedId = null; renderLayers(); });
      sync();
    }

    /* --- upload --- */
    var drop = $('drop'), fileInput = $('fileInput');
    $('uploadBtn').addEventListener('click', function () { fileInput.click(); });
    // The whole dashed zone is the target, not just the button inside
    // it — clicks landing on the button itself are left to the button.
    drop.addEventListener('click', function (e) {
      if (e.target.closest('button, input, a')) return;
      fileInput.click();
    });
    fileInput.addEventListener('change', function () {
      if (fileInput.files && fileInput.files.length) handleFiles(fileInput.files);
      fileInput.value = '';
    });
    ['dragenter', 'dragover'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('over'); }); });
    ['dragleave', 'drop'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('over'); }); });
    drop.addEventListener('drop', function (e) {
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) handleFiles(e.dataTransfer.files);
    });
    // A file dropped anywhere else on the page must not navigate the
    // browser to the image (which would throw the design away).
    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('drop', function (e) { e.preventDefault(); });
    // Every image the user picked becomes a print, read one at a time in the order
    // given, so the print list matches the pick order.
    function handleFiles(fileList) {
      var files = Array.prototype.slice.call(fileList || []);
      // The drop filter must match the file picker's accept list exactly: it used to
      // accept ANY image/* type, so an SVG or HEIC took a different path and failed later.
      var images = files.filter(function (f) {
        if (/^image\/(png|jpeg|webp|gif)$/.test(f.type || '')) return true;
        // Some browsers hand over an empty or generic MIME type for a good image:
        // fall back to the extension and let the read fail gracefully if it isn't one.
        return /\.(png|jpe?g|webp|gif)$/i.test(f.name || '');
      });
      if (!images.length) {
        if (files.length) toast('That file is not a supported image — try a PNG, JPG, WebP or GIF.');
        return;
      }
      if (images.length < files.length) toast('Skipped ' + (files.length - images.length) + ' unsupported file(s) — PNG, JPG, WebP or GIF only.');
      var chain = Promise.resolve();
      var added = [];
      images.forEach(function (f) {
        chain = chain.then(function () {
          return readImageFile(f).then(function (name) { if (name) added.push(name); });
        });
      });
      chain.then(function () {
        if (added.length === 1) toast(added[0] + ' added — drag it right on the garment to place it anywhere.');
        else if (added.length > 1) toast(added.length + ' prints added — drag them right on the garment to place them.');
      });
    }
    function readImageFile(file) {
      return new Promise(function (resolve) {
        var reader = new FileReader();
        reader.onload = function () {
          var img = new Image();
          img.onload = function () {
            var prep = prepareImage(img);
            if (!prep) { toast('"' + file.name + '" is fully transparent — there is nothing to print.'); resolve(null); return; }
            var L = addLayer({
              source: prep.source, thumb: prep.thumb, aspect: prep.aspect,
              name: file.name.replace(/\.[^.]+$/, '') || 'Uploaded art'
            }, true);
            resolve(L.name);
          };
          img.onerror = function () { toast('Could not read "' + file.name + '".'); resolve(null); };
          img.src = reader.result;
        };
        reader.onerror = function () { toast('Could not read "' + file.name + '".'); resolve(null); };
        reader.readAsDataURL(file);
      });
    }
    /* Cap the texture at 2048px and trim transparent borders, so the
       print's box (and its drag outline) matches the visible artwork
       exactly instead of the file's empty margins. 2048 (not 1024):
       a large print fills much of the stage, and at 1024 the art
       itself turned visibly pixelly before the screen ever saw it. */
    function makeThumb(srcCanvas) {
      var t = document.createElement('canvas');
      var s = Math.min(1, 96 / Math.max(srcCanvas.width, srcCanvas.height));
      t.width = Math.max(1, Math.round(srcCanvas.width * s));
      t.height = Math.max(1, Math.round(srcCanvas.height * s));
      t.getContext('2d').drawImage(srcCanvas, 0, 0, t.width, t.height);
      return t.toDataURL('image/png');
    }
    function prepareImage(img) {
      var iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
      if (!iw || !ih) return null;
      var scale = Math.min(1, 2048 / Math.max(iw, ih));
      var w = Math.max(1, Math.round(iw * scale)), h = Math.max(1, Math.round(ih * scale));
      var c = document.createElement('canvas'); c.width = w; c.height = h;
      c.getContext('2d').drawImage(img, 0, 0, w, h);
      var data = null;
      try {
        var aw = Math.min(w, 256), ah = Math.max(1, Math.round(h * aw / w));
        var ac = document.createElement('canvas'); ac.width = aw; ac.height = ah;
        var actx = ac.getContext('2d');
        actx.drawImage(c, 0, 0, aw, ah);
        data = actx.getImageData(0, 0, aw, ah).data;
        var minx = aw, miny = ah, maxx = -1, maxy = -1;
        for (var yy = 0; yy < ah; yy++) {
          for (var xx = 0; xx < aw; xx++) {
            if (data[(yy * aw + xx) * 4 + 3] > 10) {
              if (xx < minx) minx = xx; if (xx > maxx) maxx = xx;
              if (yy < miny) miny = yy; if (yy > maxy) maxy = yy;
            }
          }
        }
        if (maxx < 0) return null; // fully transparent
        var sx = w / aw, sy = h / ah;
        var x0 = Math.max(0, Math.floor(minx * sx) - 1), y0 = Math.max(0, Math.floor(miny * sy) - 1);
        var x1 = Math.min(w, Math.ceil((maxx + 1) * sx) + 1), y1 = Math.min(h, Math.ceil((maxy + 1) * sy) + 1);
        if (x1 - x0 < w - 1 || y1 - y0 < h - 1) {
          var crop = document.createElement('canvas');
          crop.width = x1 - x0; crop.height = y1 - y0;
          crop.getContext('2d').drawImage(c, x0, y0, crop.width, crop.height, 0, 0, crop.width, crop.height);
          return { source: crop, aspect: crop.width / crop.height, thumb: makeThumb(crop) };
        }
      } catch (e) { /* alpha scan unavailable: use the image as-is */ }
      return { source: c, aspect: w / h, thumb: makeThumb(c) };
    }

    /* --- stage controls --- */
    // One place owns the view highlight, so it can never claim a view the camera
    // has left: preset clicks set it, the editor's Front/Back buttons set it, and grabbing the camera to orbit clears it.
    function setActiveView(name) {
      document.querySelectorAll('[data-view]').forEach(function (x) {
        var on = x.dataset.view === name;
        x.classList.toggle('on', on);
        x.setAttribute('aria-pressed', String(on));
      });
    }
    document.querySelectorAll('[data-view]').forEach(function (b) {
      b.addEventListener('click', function () {
        setActiveView(b.dataset.view);
        var v = b.dataset.view;
        flyTo(v === 'front' ? 0 : v === 'angle' ? 38 : v === 'back' ? 180 : 90);
      });
    });
    controls.addEventListener('start', function () {
      // Grabbing the camera always wins: a preset flight still in progress must stop
      // steering the camera, and the view highlight clears either way.
      camAnim = null;
      setActiveView(null);
    });
    $('spinBtn').addEventListener('click', function () {
      state.autoSpin = !state.autoSpin;
      $('spinBtn').classList.toggle('on', state.autoSpin);
      $('spinBtn').setAttribute('aria-pressed', String(state.autoSpin));
    });
    function makeSnapshotBg() {
      var c = document.createElement('canvas'); c.width = c.height = 1200;
      var g = c.getContext('2d');
      // The stage backdrop is a radial gradient (130% 100% at 50% 22%), not a linear
      // one: reproduce it, so the export matches what the user sees.
      var grad = g.createRadialGradient(600, 264, 0, 600, 264, 1560);
      grad.addColorStop(0, snapshotStops[0]); grad.addColorStop(0.58, snapshotStops[1]); grad.addColorStop(1, snapshotStops[2]);
      g.fillStyle = grad; g.fillRect(0, 0, 1200, 1200);
      var t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    }
    var snapshotBusy = false;
    function snapshot(transparent) {
      // No garment on stage yet (still loading, or its load failed): never hand the
      // user a blank PNG with a success message — same while another garment loads.
      if (!active || state.garment !== activeKey) { toast('The garment is still loading — try again in a moment.'); return; }
      if (snapshotBusy) return;
      snapshotBusy = true;
      // The export renders a 1200×1200 frame and encodes a PNG on the main thread:
      // disable both export buttons and say so first, then let the browser paint.
      var btns = [$('shotBtn'), $('downloadBtn')];
      btns.forEach(function (b) { b.disabled = true; });
      toast('Saving your design…');
      setTimeout(function () {
        try { snapshotNow(transparent); } finally {
          snapshotBusy = false;
          btns.forEach(function (b) { b.disabled = false; });
        }
      }, 30);
    }
    function snapshotNow(transparent) {
      var w = stage.clientWidth, h = stage.clientHeight;
      // The export is always exactly 1200×1200: the renderer's pixel ratio is a display
      // property, and letting it leak in made the same design download at different sizes.
      var prevPR = renderer.getPixelRatio();
      renderer.setPixelRatio(1);
      renderer.setSize(1200, 1200, false);
      camera.aspect = 1; camera.updateProjectionMatrix();
      // Frame the export like the preset views (standard distance, current azimuth):
      // a square render at the user's arbitrary zoom framed it differently from the preview.
      var prevCamPos = camera.position.clone();
      var dir = camera.position.clone().sub(controls.target).normalize();
      camera.position.copy(controls.target).addScaledVector(dir, 6.1);
      camera.lookAt(controls.target);
      var prevGround = ground.visible, prevPool = pool.visible, prevGizmo = gizmo.visible;
      gizmo.visible = false; // the selection outline is an editor aid, not part of the design
      var bgTex = null;
      if (transparent) { ground.visible = false; pool.visible = false; }
      else { bgTex = makeSnapshotBg(); scene.background = bgTex; }
      renderer.render(scene, camera);
      var url = renderer.domElement.toDataURL('image/png');
      scene.background = null;
      if (bgTex) bgTex.dispose();
      ground.visible = prevGround; pool.visible = prevPool; gizmo.visible = prevGizmo;
      renderer.setPixelRatio(prevPR);
      renderer.setSize(w, h, false);
      camera.aspect = w / h; camera.updateProjectionMatrix();
      camera.position.copy(prevCamPos); camera.lookAt(controls.target);
      renderer.render(scene, camera);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'designite-' + state.garment + '-design.png';
      document.body.appendChild(a); a.click(); a.remove();
      toast('Design saved as a PNG' + (transparent ? ' with a transparent background.' : '.'));
    }
    $('shotBtn').addEventListener('click', function () { snapshot(false); });
    $('downloadBtn').addEventListener('click', function () { snapshot(true); });

    /* --- init --- */
    applyColor();
    renderLayers();
    loadGarment(state.garment);
    // Webfonts last: a stylesheet injected here can no longer gate any script,
    // so a slow font CDN never delays the app itself.
    (function () {
      var l = document.createElement('link');
      l.rel = 'stylesheet';
      l.href = 'https://fonts.googleapis.com/css2?family=Sora:wght@500;600;700;800&family=Manrope:wght@400;500;600;700;800&display=swap';
      document.head.appendChild(l);
    })();
    