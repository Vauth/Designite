window.addEventListener('error', function (e) {
        // Benign races inside three.js' OrbitControls (a pointer that
        // ends mid-gesture) and ResizeObserver noise are not app
        // errors — never banner the user for them.
        var msg = e.message || '';
        if (/setPointerCapture|No active pointer|ResizeObserver loop|webgl-unavailable|three-unavailable/i.test(msg)) return;
        var b = document.getElementById('errbox');
        if (b) {
          b.style.display = 'block';
          b.textContent = 'Something went wrong: ' + (msg || 'unknown error');
          setTimeout(function () { b.style.display = 'none'; }, 7000);
        }
      });
