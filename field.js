/* The field. One fixed canvas of monospace characters over the whole window;
   what each cell shows is worked out afresh every frame from where the page is.
   Each <section data-field> names the behaviour of the field across it:
     hero    waves, and the impossible S far larger than the window
     swirl   waves whose alphabet keeps being replaced
     agent   noise that something rewrites, marked until accepted
     bezier  a curve with its handles, in type
     pages   spreads with their page numbers
     void    almost nothing
     hills   lines to a horizon
   The canvas lies behind the page. Every frame the cells are written into one
   small buffer (a glyph and a colour each) and drawn in a single WebGL call, so
   a frame costs the same however full the field is, and nothing piles up. Cells
   wholly under a solid box ([data-solid]) are skipped. Without WebGL the same
   cells are drawn one at a time on a 2D canvas.
   From the Solipsis website, where the page scrolls through all of them; here
   the window has one, hero, finer, and a slower pace while another window is in use.
   No libraries, no network. ?still shows the reduced-motion picture. */
(function () {
  'use strict';

  var root = document.documentElement;
  var canvas = document.getElementById('field');
  if (!canvas || !canvas.getContext) return;
  var GLOPT = { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, powerPreference: 'low-power' };
  var gl = null, ctx = null, glr = null;
  try { gl = canvas.getContext('webgl', GLOPT) || canvas.getContext('experimental-webgl', GLOPT); } catch (e) { gl = null; }
  if (gl && !(glr = initGL())) {                    // WebGL that can't run our shader: a fresh canvas, in 2D
    var plain = canvas.cloneNode(false);
    canvas.parentNode.replaceChild(plain, canvas);
    canvas = plain; gl = null;
  }
  if (!gl) { ctx = canvas.getContext('2d'); if (!ctx) return; }
  root.classList.add('js');

  var mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  var forced = /[?&]still\b/.test(location.search);
  var still = forced || !!(mq && mq.matches);

  /* ---------- colour ---------- */

  var BG = [11, 7, 22], BGCSS = 'rgb(11,7,22)';
  // the logo's oxide colours, as a ring
  var KEYS = ['#ffd166', '#ff8a2a', '#f23ca8', '#8a4dff', '#3155ff', '#2f9bff', '#10b8d0', '#22d98a'];
  var STEPS = 3, HUES = KEYS.length * STEPS;
  var LAV = HUES, WHITE = HUES + 1, NH = HUES + 2;
  var PINK = 2 * STEPS;
  var LEVELS = [0.17, 0.3, 0.48, 0.72, 1], NL = 6;      // level 5 is pushed towards white
  var RGB = [], COL = [], PACK = null;

  function hex(h) { return [parseInt(h.substr(1, 2), 16), parseInt(h.substr(3, 2), 16), parseInt(h.substr(5, 2), 16)]; }
  (function () {
    var h, l, a, b, f, c, base = [];
    for (h = 0; h < HUES; h++) {
      a = hex(KEYS[(h / STEPS) | 0]); b = hex(KEYS[(((h / STEPS) | 0) + 1) % KEYS.length]); f = (h % STEPS) / STEPS;
      base.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]);
    }
    base.push([176, 164, 222]);
    base.push([255, 246, 236]);
    for (h = 0; h < NH; h++) for (l = 0; l < NL; l++) {
      c = base[h];
      c = l < 5 ? [BG[0] + (c[0] - BG[0]) * LEVELS[l], BG[1] + (c[1] - BG[1]) * LEVELS[l], BG[2] + (c[2] - BG[2]) * LEVELS[l]]
                : [c[0] + (255 - c[0]) * 0.5, c[1] + (255 - c[1]) * 0.5, c[2] + (255 - c[2]) * 0.5];
      RGB.push(c);
      COL.push('rgb(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ')');
    }
    PACK = new Uint32Array(RGB.length);              // r, g, b as the buffer's first three bytes
    for (h = 0; h < RGB.length; h++) PACK[h] = (RGB[h][0] | 0) | ((RGB[h][1] | 0) << 8) | ((RGB[h][2] | 0) << 16);
  })();

  /* ---------- glyphs ---------- */

  var GLYPHS = " .,:;'`\"^~-_=+*#%@/\\|<>()[]{}!?&$oOxXWMil0123456789\u00b7\u00af";
  var NG = GLYPHS.length;
  function gi(ch) { return GLYPHS.indexOf(ch); }
  function gs(s) { var a = [], k; for (k = 0; k < s.length; k++) a.push(gi(s[k])); return a; }
  var gDot = gi('.'), gPlus = gi('+'), gStar = gi('*'), gDash = gi('-'), gUnder = gi('_'), gMacron = gi('\u00af'),
      gBar = gi('|'), gSlash = gi('/'), gBack = gi('\\'), gO = gi('o'), gBigO = gi('O'), gTilde = gi('~'),
      gHash = gi('#'), gAt = gi('@'), gColon = gi(':'), gEq = gi('='), gMid = gi('\u00b7'), gTick = gi("'"), g0 = gi('0');
  var RAMPS = [gs("   .:-=+*#%@"), gs("   .,;!/|XW$"), gs("   '^~<>(){}&"), gs("   .:il!?0O&M")];
  var RAW = gs(".:;,'`^~-=+*<>ilox");
  var HEAVY = gs("#%@&$WMX0#%@");
  var FONT = '"Cascadia Mono","Cascadia Code",Consolas,"SF Mono",Menlo,"DejaVu Sans Mono","Liberation Mono","Roboto Mono",monospace';

  /* ---------- the grid ---------- */

  var dpr = 1, cwp = 8, chp = 16, cols = 0, rows = 0, cssCw = 8, cssCh = 16, vw = 0, vh = 0, coarse = 1;
  var atlas = document.createElement('canvas'), PER = 128, atlasKey = '';
  var GPER = 16, GSOLID = NG;                         // the WebGL atlas: 16 glyphs a row, then one solid cell
  var buf = null, buf8 = null;                        // a cell: r, g, b, glyph
  var Hh, mask, wob, rowReg, rev, eid, typ, acc, ov;

  function hash(x, y) {
    var n = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }

  /* ---------- drawing: one call a frame ---------- */

  function initGL() {
    var vs = 'attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }';
    var fs = '#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n' +
      'uniform sampler2D uData; uniform sampler2D uAtlas;\n' +
      'uniform vec2 uCell; uniform vec2 uGrid; uniform vec2 uAtlasGrid; uniform float uH; uniform vec3 uBg;\n' +
      'void main() {\n' +
      '  vec2 q = vec2(gl_FragCoord.x, uH - gl_FragCoord.y);\n' +
      '  vec2 cell = floor(q / uCell);\n' +
      '  vec2 local = q - cell * uCell;\n' +
      '  vec4 d = texture2D(uData, (cell + 0.5) / uGrid);\n' +
      '  float g = floor(d.a * 255.0 + 0.5);\n' +
      '  vec2 ag = vec2(mod(g, uAtlasGrid.x), floor(g / uAtlasGrid.x));\n' +
      '  float a = texture2D(uAtlas, (ag * uCell + local) / (uAtlasGrid * uCell)).a;\n' +
      '  gl_FragColor = vec4(mix(uBg, d.rgb, a), 1.0);\n' +
      '}';
    function sh(type, src) {
      var o = gl.createShader(type);
      gl.shaderSource(o, src); gl.compileShader(o);
      return gl.getShaderParameter(o, gl.COMPILE_STATUS) ? o : null;
    }
    var v = sh(gl.VERTEX_SHADER, vs), f = sh(gl.FRAGMENT_SHADER, fs), prog, quad, r, k;
    if (!v || !f) return null;
    prog = gl.createProgram();
    gl.attachShader(prog, v); gl.attachShader(prog, f); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
    gl.useProgram(prog);
    quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    k = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(k); gl.vertexAttribPointer(k, 2, gl.FLOAT, false, 0, 0);
    r = { data: gl.createTexture(), atlas: gl.createTexture(), w: 0, h: 0 };
    ['uData', 'uAtlas', 'uCell', 'uGrid', 'uAtlasGrid', 'uH', 'uBg'].forEach(function (n) { r[n] = gl.getUniformLocation(prog, n); });
    [r.data, r.atlas].forEach(function (t, unit) {
      gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    });
    gl.uniform1i(r.uData, 0); gl.uniform1i(r.uAtlas, 1);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);
    return r;
  }

  // the glyphs as the canvas sets them, each in its own cell
  function glyphFont(a) {
    var adv, fontPx, cap;
    a.font = '600 100px ' + FONT;
    adv = a.measureText('M').width / 100 || 0.6;
    fontPx = Math.min(cwp / adv * 1.02, chp * 0.9);
    a.font = '600 ' + fontPx + 'px ' + FONT;
    a.textAlign = 'center';
    a.textBaseline = 'alphabetic';
    cap = a.measureText('M').actualBoundingBoxAscent || fontPx * 0.7;
    return Math.round((chp + cap) / 2);
  }

  function buildAtlas() {
    var key = cwp + 'x' + chp + (gl ? 'gl' : '');
    if (key === atlasKey) return;
    atlasKey = key;
    var n, a, base, c, g, k, ax, ay, grows;
    if (gl) {                                         // white glyphs: the shader gives them their colour
      grows = Math.ceil((NG + 1) / GPER);
      atlas.width = GPER * cwp; atlas.height = grows * chp;
      a = atlas.getContext('2d');
      a.clearRect(0, 0, atlas.width, atlas.height);
      base = glyphFont(a);
      a.fillStyle = '#fff';
      for (g = 1; g < NG; g++) {
        ax = (g % GPER) * cwp; ay = ((g / GPER) | 0) * chp;
        a.save(); a.beginPath(); a.rect(ax, ay, cwp, chp); a.clip();
        a.fillText(GLYPHS[g], ax + cwp / 2, ay + base);
        a.restore();
      }
      a.fillRect((GSOLID % GPER) * cwp, ((GSOLID / GPER) | 0) * chp, cwp, chp);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, glr.atlas);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas);
      gl.uniform2f(glr.uAtlasGrid, GPER, grows);
      atlas.width = atlas.height = 1;                 // the texture has it now
      return;
    }
    n = NH * NL * NG;
    atlas.width = PER * cwp;
    atlas.height = Math.ceil(n / PER) * chp;
    a = atlas.getContext('2d');
    base = glyphFont(a);
    for (c = 0; c < NH * NL; c++) {
      a.fillStyle = COL[c];
      for (g = 1; g < NG; g++) {
        k = c * NG + g; ax = (k % PER) * cwp; ay = ((k / PER) | 0) * chp;
        a.save(); a.beginPath(); a.rect(ax, ay, cwp, chp); a.clip();
        a.fillText(GLYPHS[g], ax + cwp / 2, ay + base);
        a.restore();
      }
    }
  }

  function begin() {
    if (gl) buf.fill(0);
    else { ctx.fillStyle = BGCSS; ctx.fillRect(0, 0, canvas.width, canvas.height); }
  }
  function put(x, y, g, c) {
    if (gl) { buf[y * cols + x] = PACK[c] | (g << 24); return; }
    var k = c * NG + g;
    ctx.drawImage(atlas, (k % PER) * cwp, ((k / PER) | 0) * chp, cwp, chp, x * cwp, y * chp, cwp, chp);
  }
  function over(x, y, g, c) {                          // a glyph in place of whatever the cell had
    if (!gl) { ctx.fillStyle = BGCSS; ctx.fillRect(x * cwp, y * chp, cwp, chp); }
    put(x, y, g, c);
  }
  function solid(x, y, c) {
    if (gl) buf[y * cols + x] = PACK[c] | (GSOLID << 24);
    else { ctx.fillStyle = COL[c]; ctx.fillRect(x * cwp, y * chp, cwp, chp); }
  }
  function end() {
    if (!gl) return;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, glr.data);
    if (glr.w !== cols || glr.h !== rows) {
      glr.w = cols; glr.h = rows;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, cols, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, buf8);
    } else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, cols, rows, gl.RGBA, gl.UNSIGNED_BYTE, buf8);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /* The cells are the size the field settled at when it was first shown: about 14 px
     wide on a desktop. Only the 2D fallback still makes them bigger on a slow machine. */
  function resize() {
    var w = canvas.clientWidth || window.innerWidth, h = canvas.clientHeight || window.innerHeight, cw, i, x, y;
    vw = w; vh = window.innerHeight || h;
    dpr = Math.min(window.devicePixelRatio || 1, w < 700 ? 2 : 1.5);
    cw = 8.6 * coarse;
    while ((w / cw) * (h / (cw * 2)) > 15000) cw *= 1.08;
    cwp = Math.max(4, Math.round(cw * dpr)); chp = cwp * 2;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    cols = Math.ceil(canvas.width / cwp); rows = Math.ceil(canvas.height / chp);
    cssCw = cwp / dpr; cssCh = chp / dpr;
    buildAtlas();
    if (gl) {
      buf = new Uint32Array(cols * rows); buf8 = new Uint8Array(buf.buffer);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(glr.uCell, cwp, chp); gl.uniform2f(glr.uGrid, cols, rows); gl.uniform1f(glr.uH, canvas.height);
      gl.uniform3f(glr.uBg, BG[0] / 255, BG[1] / 255, BG[2] / 255);
    }
    canvas.setAttribute('data-info', (gl ? 'webgl ' : '2d ') + cols + 'x' + rows + ' cells of ' + cwp + 'x' + chp);
    Hh = new Float32Array(cols * rows);
    for (y = 0, i = 0; y < rows; y++) for (x = 0; x < cols; x++, i++) Hh[i] = hash(x + 11, y + 7);
    mask = new Uint8Array(cols * rows);
    wob = new Float32Array(cols);
    rowReg = new Int8Array(rows);
    rev = new Uint8Array(cols * rows); eid = new Uint8Array(cols * rows);
    typ = new Float32Array(cols * rows); acc = new Float32Array(cols * rows);
    ov = new Int32Array(cols * rows);
    me.x = Math.min(cols - 1, me.x < 0 ? (cols * 0.72) | 0 : me.x); me.y = Math.min(rows - 1, me.y < 0 ? (rows * 0.3) | 0 : me.y);
    me.tx = me.x; me.ty = me.y; me.trail = [];
    ag.edit = null; ag.next = 0; ag.at = 0; ag.seed = 7;
    if (still) for (i = 0; i < 700; i++) agentStep(0.05);
  }

  /* ---------- the impossible S: the logo's own faces, looked up per cell ---------- */

  var S_FACES = [{"p":[124.13,60.3,111.63,81.95,98.23,58.75,110.74,37.09],"m":[228.29,161.47,-192.12,252.44,-3.68,72.85],"s":[[0,"#22c76a"],[0.3,"#10b8d0"],[0.65,"#3155ff"],[1,"#7a2cff"]]},{"p":[86.62,81.95,111.63,81.95,98.23,58.75,73.22,58.75],"m":[235.52,174.03,-210.21,221.01,-9.57,62.61],"s":[[0,"#ff8a2a"],[0.25,"#f23ca8"],[0.5,"#8a4dff"],[0.75,"#2f9bff"],[1,"#22d98a"]]},{"p":[56.26,146.92,81.26,146.92,51.79,95.88,26.78,95.88],"m":[215.43,139.21,-235.76,176.85,7.13,61.85],"s":[[0,"#ff8a2a"],[0.25,"#f23ca8"],[0.5,"#8a4dff"],[0.75,"#2f9bff"],[1,"#22d98a"]]},{"p":[81.26,103.61,68.76,125.27,64.3,117.53,76.8,95.88],"m":[116.98,-31.27,-176.04,280.19,37.36,114.2],"s":[[0,"#22c76a"],[0.3,"#10b8d0"],[0.65,"#3155ff"],[1,"#7a2cff"]]},{"p":[81.26,103.61,127.7,103.61,115.2,125.27,68.76,125.27],"m":[46.44,0,2.27,42.51,75.01,114.44],"s":[[0,"#ffd166"],[0.55,"#ff9a5c"],[1,"#d36be0"]]},{"p":[81.26,146.92,127.7,146.92,115.2,125.27,68.76,125.27],"m":[260.05,194.89,-226.12,247.55,-14.82,27.82],"s":[[0,"#ff8a2a"],[0.25,"#f23ca8"],[0.5,"#8a4dff"],[0.75,"#2f9bff"],[1,"#22d98a"]]},{"p":[73.22,15.44,98.23,15.44,51.79,95.88,26.78,95.88],"m":[46.44,-80.44,100.24,46.43,39.29,95.88],"s":[[0,"#ffd84a"],[0.35,"#a6ff7a"],[0.7,"#5ff0e0"],[1,"#7ab8ff"]]},{"p":[110.74,37.09,64.3,117.53,51.79,95.88,98.23,15.44],"m":[237.07,213.15,-168.57,201.97,1.22,44.85],"s":[[0,"#22c76a"],[0.3,"#10b8d0"],[0.65,"#3155ff"],[1,"#7a2cff"]]},{"p":[106.27,190.23,118.77,168.58,132.17,191.78,119.66,213.44],"m":[228.29,161.47,-192.12,252.44,5.79,16.21],"s":[[0,"#22c76a"],[0.3,"#10b8d0"],[0.65,"#3155ff"],[1,"#7a2cff"]]},{"p":[143.78,168.58,118.77,168.58,132.17,191.78,157.18,191.78],"m":[235.52,174.03,-210.21,221.01,4.45,13.89],"s":[[0,"#ff8a2a"],[0.25,"#f23ca8"],[0.5,"#8a4dff"],[0.75,"#2f9bff"],[1,"#22d98a"]]},{"p":[174.14,103.61,149.14,103.61,178.61,154.66,203.61,154.66],"m":[215.43,139.21,-235.76,176.85,7.84,49.48],"s":[[0,"#ff8a2a"],[0.25,"#f23ca8"],[0.5,"#8a4dff"],[0.75,"#2f9bff"],[1,"#22d98a"]]},{"p":[149.14,146.92,161.64,125.27,166.11,133,153.6,154.66],"m":[116.98,-31.27,-176.04,280.19,76.06,167.6],"s":[[0,"#22c76a"],[0.3,"#10b8d0"],[0.65,"#3155ff"],[1,"#7a2cff"]]},{"p":[149.14,146.92,102.7,146.92,115.2,125.27,161.64,125.27],"m":[46.44,0,2.27,42.51,108.95,136.09],"s":[[0,"#b45ee0"],[0.45,"#c9683f"],[1,"#8f4a1c"]]},{"p":[149.14,103.61,102.7,103.61,115.2,125.27,161.64,125.27],"m":[260.05,194.89,-226.12,247.55,-14.82,27.82],"s":[[0,"#ff8a2a"],[0.25,"#f23ca8"],[0.5,"#8a4dff"],[0.75,"#2f9bff"],[1,"#22d98a"]]},{"p":[157.18,235.09,132.17,235.09,178.61,154.66,203.61,154.66],"m":[46.44,-80.44,100.24,46.43,144.67,235.09],"s":[[0,"#7ab8ff"],[0.35,"#c9a2ff"],[0.7,"#ff9fd6"],[1,"#ffb37a"]]},{"p":[119.66,213.44,166.11,133,178.61,154.66,132.17,235.09],"m":[237.07,213.15,-168.57,201.97,-7.88,-7.47],"s":[[0,"#22c76a"],[0.3,"#10b8d0"],[0.65,"#3155ff"],[1,"#7a2cff"]]}];
  var SW = 239, SH = 253;
  var sFace = new Uint8Array(SW * SH), sHue = new Uint8Array(SW * SH), sLvl = new Uint8Array(SW * SH);
  var sAx = [], sAy = [];

  (function buildS() {
    var f, u, v, j, k, p, n, a, b, inside, face, m, det, gx, s0, s1, c, best, bd, h, l, d, e, len, ex, ey, x, y;
    for (j = 0; j < SW * SH; j++) sFace[j] = 255;
    for (f = 0; f < S_FACES.length; f++) {           // the long edge: the way a face runs
      p = S_FACES[f].p; best = 0; sAx[f] = 1; sAy[f] = 0;
      for (k = 0; k < p.length; k += 2) {
        ex = p[(k + 2) % p.length] - p[k]; ey = p[(k + 3) % p.length] - p[k + 1]; len = ex * ex + ey * ey;
        if (len > best) { best = len; sAx[f] = ex / Math.sqrt(len); sAy[f] = ey / Math.sqrt(len); }
      }
      S_FACES[f].rgb = S_FACES[f].s.map(function (st) { return hex(st[1]); });
    }
    for (v = 0; v < SH; v++) for (u = 0; u < SW; u++) {
      x = u + 0.5; y = v + 0.5; face = 255;
      for (f = S_FACES.length - 1; f >= 0 && face === 255; f--) {
        p = S_FACES[f].p; n = p.length; inside = false;
        for (a = 0, b = n - 2; a < n; b = a, a += 2) {
          if ((p[a + 1] > y) !== (p[b + 1] > y) && x < (p[b] - p[a]) * (y - p[a + 1]) / (p[b + 1] - p[a + 1]) + p[a]) inside = !inside;
        }
        if (inside) face = f;
      }
      if (face === 255) continue;
      j = v * SW + u; sFace[j] = face;
      m = S_FACES[face].m; det = m[0] * m[3] - m[1] * m[2];
      gx = (m[3] * (x - m[4]) - m[2] * (y - m[5])) / det;
      gx = gx < 0 ? 0 : gx > 1 ? 1 : gx;
      s0 = S_FACES[face].s; s1 = S_FACES[face].rgb;
      for (k = 0; k < s0.length - 2 && gx > s0[k + 1][0]; k++) {}
      d = (gx - s0[k][0]) / ((s0[k + 1][0] - s0[k][0]) || 1); d = d < 0 ? 0 : d > 1 ? 1 : d;
      c = [s1[k][0] + (s1[k + 1][0] - s1[k][0]) * d, s1[k][1] + (s1[k + 1][1] - s1[k][1]) * d, s1[k][2] + (s1[k + 1][2] - s1[k][2]) * d];
      bd = 1e9;
      for (h = 0; h < HUES; h++) for (l = 3; l < NL; l++) {
        e = RGB[h * NL + l];
        d = (e[0] - c[0]) * (e[0] - c[0]) + (e[1] - c[1]) * (e[1] - c[1]) + (e[2] - c[2]) * (e[2] - c[2]);
        if (d < bd) { bd = d; sHue[j] = h; sLvl[j] = l; }
      }
    }
  })();

  var sOn = false, sCx = 0, sCy = 0, sCos = 1, sSin = 0, sInv = 1, sGone = 0;

  function placeS() {
    var y = window.pageYOffset || 0, doc = document.documentElement.scrollHeight, W = canvas.width, H = canvas.height;
    var p = y / (0.95 * vh), e = (y + vh - (doc - 0.75 * vh)) / (0.75 * vh), base, k, rot, mx, my;
    sOn = false;
    if (p >= 1.05 && e <= 0) return;
    base = Math.min(1.55 * vw, 1.12 * vh * SW / SH) * dpr / SW;
    mx = ptr.seen ? (ptr.x / vw - 0.5) : 0; my = ptr.seen ? (ptr.y / vh - 0.5) : 0;
    if (p < 1.05) {
      k = base * (1 + 2.1 * p * p);
      rot = 0.085 * Math.sin(T * 0.23) + p * 0.55;
      sCx = W * (0.6 + 0.025 * Math.sin(T * 0.13) - 0.03 * mx - 0.2 * p);
      sCy = H * (0.47 + 0.03 * Math.cos(T * 0.17) - 0.03 * my - 0.1 * p);
      sGone = (p - 0.5) / 0.5;
    } else {
      e = e > 1 ? 1 : e;
      k = base * (2.6 - 1.75 * e);
      rot = 0.085 * Math.sin(T * 0.23) - (1 - e) * 0.6;
      sCx = W * (0.6 + 0.025 * Math.sin(T * 0.13) - 0.03 * mx);
      sCy = H * (0.5 + 0.03 * Math.cos(T * 0.17) - 0.03 * my + 0.25 * (1 - e));
      sGone = 1 - e / 0.6;
    }
    sOn = true; sInv = 1 / k; sCos = Math.cos(rot); sSin = Math.sin(rot);
  }

  // is this cell on the S? If so, says what to draw there
  function onS(x, y, i) {
    var n = 0, idx = -1, a, b, dx, dy, u, v, j, f, q, lane, gd, ph, lv, hu, band;
    if (sGone > 0 && Hh[i] < sGone) return false;
    for (b = 0; b < 2; b++) for (a = 0; a < 2; a++) {
      dx = (x + 0.25 + a * 0.5) * cwp - sCx; dy = (y + 0.25 + b * 0.5) * chp - sCy;
      u = (dx * sCos + dy * sSin) * sInv + SW / 2; v = (-dx * sSin + dy * sCos) * sInv + SH / 2;
      if (u < 0 || v < 0 || u >= SW || v >= SH) continue;
      j = (v | 0) * SW + (u | 0);
      if (sFace[j] !== 255) { n++; if (idx < 0) idx = j; }
    }
    if (!n) return false;
    f = sFace[idx]; u = idx % SW; v = (idx / SW) | 0;
    q = (u * sAx[f] + v * sAy[f]) * sInv * 0.11 * cwp;        // along the face, in cells
    lane = ((-u * sAy[f] + v * sAx[f]) * sInv * 0.07 * cwp) | 0;
    gd = (u + v) / (SW + SH);
    band = q * 0.16 - T * (0.55 + (f % 3) * 0.12) * ((f & 1) ? 1 : -1);
    band -= Math.floor(band);
    ph = gd * 1.4 - T * 0.11; ph -= Math.floor(ph);
    hu = (sHue[idx] + Math.round(1.6 * Math.sin(T * 0.5 + gd * 8)) + HUES) % HUES;
    lv = sLvl[idx];
    if (n < 4) { oG = n < 2 ? gColon : gPlus; oH = WHITE; oL = 5; return true; }   // the edge, as the logo's hairline
    if (band < 0.18) lv = 5; else if (band > 0.72) lv = lv - 1;
    if (ph < 0.06) lv = 5;
    oG = HEAVY[(hash((q - T * 1.7 * ((f & 1) ? 1 : -1)) | 0, lane + f * 31) * HEAVY.length) | 0];
    oH = hu; oL = lv;
    return true;
  }

  /* ---------- the one character that is you ---------- */

  var me = { x: -1, y: -1, tx: 0, ty: 0, trail: [], clock: 0, idle: 0, wander: 0 };
  var ptr = { x: 0, y: 0, seen: false, at: -100 };
  var rips = [];

  function meStep(dt) {
    var dx, dy;
    me.clock += dt;
    if (T - ptr.at > 5) {                                  // nobody is moving it: it walks about
      me.wander -= dt;
      if (me.wander <= 0) {
        me.wander = 2.5 + hash((T * 10) | 0, 3) * 3;
        me.tx = Math.max(2, Math.min(cols - 3, me.x + (((hash((T * 7) | 0, 5) - 0.5) * 44) | 0)));
        me.ty = Math.max(2, Math.min(rows - 3, me.y + (((hash((T * 7) | 0, 9) - 0.5) * 16) | 0)));
      }
    }
    while (me.clock > 0.035) {
      me.clock -= 0.035;
      dx = me.tx - me.x; dy = me.ty - me.y;
      if (!dx && !dy) continue;
      me.trail.push({ x: me.x, y: me.y, t: T });
      if (me.trail.length > 9) me.trail.shift();
      me.x += dx > 0 ? 1 : dx < 0 ? -1 : 0;
      if (Math.abs(dy) * 2 >= Math.abs(dx) || (me.x + me.y) % 2 === 0) me.y += dy > 0 ? 1 : dy < 0 ? -1 : 0;
    }
  }

  window.addEventListener('pointermove', function (e) {
    ptr.x = e.clientX; ptr.y = e.clientY; ptr.seen = true; ptr.at = T;
    me.tx = Math.max(0, Math.min(cols - 1, (e.clientX / cssCw) | 0));
    me.ty = Math.max(0, Math.min(rows - 1, (e.clientY / cssCh) | 0));
  }, { passive: true });
  window.addEventListener('pointerdown', function (e) {
    ptr.x = e.clientX; ptr.y = e.clientY; ptr.seen = true; ptr.at = T;
    me.tx = Math.max(0, Math.min(cols - 1, (e.clientX / cssCw) | 0));
    me.ty = Math.max(0, Math.min(rows - 1, (e.clientY / cssCh) | 0));
    if (still) return;
    rips.push({ x: me.tx, y: me.ty, t: T });
    if (rips.length > 4) rips.shift();
  }, { passive: true });

  /* ---------- behaviours: each sets oG (glyph), oH (hue), oL (level, -1 nothing) ---------- */

  var oG = 0, oH = 0, oL = -1, T = 0;
  var c1x = 0, c1y = 0, c2x = 0, c2y = 0;

  function fSwirl(x, y) {
    var X = x * 0.045, Y = y * 0.09, wx, wy, ax, ay, bx, by, d1, d2, v, n, ramp, k;
    wx = X + 0.8 * Math.sin(Y * 1.25 + T * 0.21) + 0.35 * Math.sin(X * 2.3 - T * 0.33);
    wy = Y + 0.8 * Math.sin(X * 1.05 - T * 0.17) + 0.35 * Math.sin(Y * 2.1 + T * 0.29);
    ax = wx - c1x; ay = wy - c1y; bx = wx - c2x; by = wy - c2y;
    d1 = Math.sqrt(ax * ax + ay * ay); d2 = Math.sqrt(bx * bx + by * by);
    v = Math.sin(d1 * 2.4 - T * 1.0) + Math.sin(d2 * 1.9 + T * 0.7) + Math.sin(wx * 1.2 + wy * 0.8 + T * 0.45);
    n = (v + 3) / 6; n = n * n * (3 - 2 * n);
    k = (((x * 0.5 + y + T * 5) / 56) | 0) & 3;             // bands, each with another alphabet
    ramp = RAMPS[k];
    k = (n * ramp.length) | 0; if (k >= ramp.length) k = ramp.length - 1;
    oG = ramp[k];
    if (!oG) { oL = -1; return; }
    oL = 1 + ((n * 4.6) | 0); if (oL > 5) oL = 5;
    oH = ((((d1 * 3 + n * 7 + T * 0.5) % HUES) + HUES) % HUES) | 0;
  }

  function fHero(x, y) {
    var X = x * 0.045, Y = y * 0.09, wx, wy, ax, ay, d1, v, n, k;
    wx = X + 0.7 * Math.sin(Y * 1.1 + T * 0.19);
    wy = Y + 0.7 * Math.sin(X * 0.9 - T * 0.16);
    ax = wx - c1x; ay = wy - c1y;
    d1 = Math.sqrt(ax * ax + ay * ay);
    v = Math.sin(d1 * 3.1 - T * 1.15) + 0.6 * Math.sin(wx * 1.7 - wy * 1.1 + T * 0.5);
    n = (v + 1.6) / 3.2;
    k = (n * 12) | 0; if (k > 11) k = 11;
    oG = RAMPS[0][k];
    if (!oG) { oL = -1; return; }
    oL = n > 0.8 ? 3 : n > 0.55 ? 2 : 1;
    oH = ((((d1 * 2.2 - T * 0.4) % HUES) + HUES) % HUES) | 0;
  }

  function fVoid(x, y, i) {
    var h = Hh[i], s, X, f, c;
    if (h > 0.972) {
      s = 0.5 + 0.5 * Math.sin(T * (0.5 + (h * 61 % 1) * 1.6) + h * 900);
      oL = 1 + ((s * 3.4) | 0); oG = s > 0.9 && h > 0.99 ? gStar : s > 0.75 ? gPlus : gDot;
      oH = (h * 733 % 1) < 0.35 ? ((h * 3571 % 1) * HUES) | 0 : LAV;
      return;
    }
    X = x * 0.5;
    f = Math.sin(X * 0.085 + T * 0.06) + Math.sin(y * 0.11 - T * 0.045 + 1.4 * Math.sin(X * 0.04 - T * 0.03)) + Math.sin(X * 0.05 + y * 0.07 + T * 0.035);
    c = f * 1.6; c -= Math.floor(c);
    if (c < 0.06) { oG = gDot; oL = 1; oH = (((f + 3) * 4) | 0) % HUES; } else oL = -1;
  }

  function fHills(x, y) {
    var S = 3, k0 = Math.floor(y / S) + 2, k, yk = 0, A, d, f;
    for (k = k0; k >= k0 - 5; k--) {
      A = 1.2 + 1.1 * Math.sin(x * 0.021 + k * 0.9 - T * 0.13);
      yk = k * S + A * Math.sin(x * 0.075 + T * 0.55 + k * 0.7) + 0.9 * Math.sin(x * 0.027 - T * 0.3 + k * 1.9);
      if (yk < y + 1) break;
    }
    if (k < k0 - 5) { oL = -1; return; }
    d = y - yk;
    oH = ((((k * 2.3 + x * 0.03 + T * 0.4) % HUES) + HUES) % HUES) | 0;
    if (d <= 0) { f = yk - y; oG = f < 0.33 ? gMacron : f < 0.67 ? gDash : gUnder; oL = 4; }
    else if (d < 1) { oG = ((x + k) & 1) ? gColon : gDot; oL = 2; }
    else if (d < 2 && ((x + k * 3) & 3) === 0) { oG = gDot; oL = 1; }
    else oL = -1;
  }

  /* the agent: something goes over the noise a block at a time and writes order into it;
     what it wrote stays pink until accepted */
  var ag = { edit: null, next: 0, at: 0, seed: 7, n: 0, cx: -1, cy: -1 };
  var eX = new Float32Array(256), eY = new Float32Array(256), eHue = new Uint8Array(256);
  var SPEED = 300, HOLD = 2.4;

  function rnd() { ag.seed = (Math.imul(ag.seed, 1664525) + 1013904223) | 0; return (ag.seed >>> 0) / 4294967296; }

  function agentStep(dt) {
    var e = ag.edit, n, xx, yy, j, w, h;
    ag.at += dt; ag.cx = -1;
    if (!e) {
      if (ag.at < ag.next) return;
      w = 14 + ((rnd() * 30) | 0); h = 4 + ((rnd() * 8) | 0);
      if (w > cols - 2) w = cols - 2;
      ag.n = (ag.n + 1) & 255;
      e = ag.edit = { w: w, h: h, x: (rnd() * (cols - w)) | 0, y: (rnd() * (rows - h)) | 0, pat: 1 + ((rnd() * 5) | 0), start: ag.at, done: 0, id: ag.n };
      e.end = e.start + w * h / SPEED;
      eX[e.id] = e.x + w / 2; eY[e.id] = e.y + h / 2; eHue[e.id] = (9 + rnd() * 14) | 0;
    }
    n = Math.min(e.w * e.h, ((ag.at - e.start) * SPEED) | 0);
    for (; e.done < n; e.done++) {
      xx = e.x + e.done % e.w; yy = e.y + ((e.done / e.w) | 0);
      if (xx >= cols || yy >= rows) continue;
      j = yy * cols + xx;
      rev[j] = e.pat; eid[j] = e.id; typ[j] = e.start + e.done / SPEED; acc[j] = e.end + HOLD;
    }
    if (n >= e.w * e.h) { ag.edit = null; ag.next = ag.at + 0.3; }
    else { ag.cx = e.x + n % e.w; ag.cy = e.y + ((n / e.w) | 0); }
  }

  function fAgent(x, y, i) {
    var p = rev[i], at = ag.at, fl, e, dx, dy, g = 0, r, q, mx, my;
    if (!p) {
      fl = hash(i, (at * 0.7 + Hh[i] * 9) | 0);
      if (fl < 0.45) { oL = -1; return; }
      oG = RAW[((fl * 977 % 1) * RAW.length) | 0]; oL = 1; oH = LAV; return;
    }
    e = eid[i]; dx = x - eX[e]; dy = y - eY[e];
    if (p === 1) { r = Math.sqrt(dx * dx * 0.25 + dy * dy); q = (((r * 1.1 - at * 1.2) % 3) + 3) % 3; g = q < 1 ? gBigO : q < 2 ? gDot : 0; }
    else if (p === 2) { g = ((x + y * 2 + ((at * 3) | 0)) & 3) === 0 ? gSlash : ((x + y * 2 + ((at * 3) | 0)) & 3) === 2 ? gDot : 0; }
    else if (p === 3) { g = (y & 1) ? 0 : (((x + ((at * 5) | 0) + y) & 3) < 2 ? gTilde : gDash); }
    else if (p === 4) { mx = (((dx | 0) % 6) + 6) % 6; my = (((dy | 0) % 3) + 3) % 3; g = my === 0 ? (mx === 0 ? gPlus : gDash) : (mx === 0 ? gBar : 0); }
    else { r = Math.abs(dx * 0.5) + Math.abs(dy); q = (((r - at * 1.5) % 4) + 4) % 4; g = q < 1 ? (dx * dy > 0 ? gSlash : gBack) : 0; }
    if (at < acc[i]) {
      if (!g) { g = gDot; oL = 1; } else oL = 4;
      oH = PINK;
      if (at - typ[i] < 0.12) { oH = WHITE; oL = 5; }
    } else {
      if (!g) { oL = -1; return; }
      oH = eHue[e]; oL = at - acc[i] < 0.3 ? 5 : 3;
    }
    oG = g;
  }

  /* a path: anchors, handles, the curve between, all in type */
  var ANCH = [
    { x: 0.05, y: 0.74, a: -1.05, l: 0.17, w: 0.23, p: 0, k: 0 },
    { x: 0.36, y: 0.27, a: 0.15, l: 0.15, w: 0.31, p: 1.7, k: 0 },
    { x: 0.66, y: 0.75, a: 0.0, l: 0.15, w: 0.19, p: 3.1, k: 0 },
    { x: 0.96, y: 0.3, a: -0.9, l: 0.17, w: 0.27, p: 4.4, k: 0 }
  ];

  function plot(px, py, g, h, l) {
    var x = (px / cwp) | 0, y = (py / chp) | 0;
    if (px < 0 || py < 0 || x >= cols || y >= rows) return;
    ov[y * cols + x] = 1 + g + (h * NL + l) * 64;
  }
  function label(x, y, s, h, l) {
    var k, g;
    if (y < 0 || y >= rows) return;
    for (k = 0; k < s.length; k++) {
      g = gi(s[k]);
      if (g > 0 && x + k >= 0 && x + k < cols) ov[y * cols + x + k] = 1 + g + (h * NL + l) * 64;
    }
  }

  function bezPrep(dt) {
    var W = canvas.width, H = canvas.height, unit = Math.min(W, H * 1.6), k, a, ang, len, mx, my, d, near, s, n, j, b;
    var P = [], x, y, dx, dy, r, f, cy, g, t, u;
    ov.fill(0);
    mx = (me.x + 0.5) * cwp; my = (me.y + 0.5) * chp;
    for (k = 0; k < ANCH.length; k++) {
      a = ANCH[k];
      ang = a.a + 0.6 * Math.sin(T * a.w + a.p); len = a.l * unit * (1 + 0.25 * Math.sin(T * a.w * 0.7 + a.p * 2));
      b = { x: a.x * W, y: a.y * H };
      b.ox = b.x + Math.cos(ang) * len; b.oy = b.y + Math.sin(ang) * len;
      d = Math.sqrt((b.ox - mx) * (b.ox - mx) + (b.oy - my) * (b.oy - my));
      near = d < unit * 0.13 && !still;
      a.k += ((near ? 1 : 0) - a.k) * Math.min(1, dt * 6);
      b.ox += (mx - b.ox) * a.k; b.oy += (my - b.oy) * a.k;       // a handle near you comes to you
      d = Math.sqrt((b.ox - b.x) * (b.ox - b.x) + (b.oy - b.y) * (b.oy - b.y)) || 1;
      b.ix = b.x - (b.ox - b.x) / d * len; b.iy = b.y - (b.oy - b.y) / d * len;
      b.held = a.k > 0.5;
      P.push(b);
    }
    for (k = 0; k < P.length; k++) {                               // handles first, the curve over them
      b = P[k];
      for (j = 0; j < 2; j++) {
        x = j ? b.ix : b.ox; y = j ? b.iy : b.oy;
        n = Math.max(2, (Math.sqrt((x - b.x) * (x - b.x) + (y - b.y) * (y - b.y)) / cwp) | 0);
        for (s = 1; s < n; s += 2) plot(b.x + (x - b.x) * s / n, b.y + (y - b.y) * s / n, gMid, LAV, 3);
      }
    }
    for (k = 0; k < P.length - 1; k++) {
      a = P[k]; b = P[k + 1];
      for (s = 0; s <= 220; s++) {
        t = s / 220; u = 1 - t;
        x = u * u * u * a.x + 3 * u * u * t * a.ox + 3 * u * t * t * b.ix + t * t * t * b.x;
        y = u * u * u * a.y + 3 * u * u * t * a.oy + 3 * u * t * t * b.iy + t * t * t * b.y;
        dx = 3 * u * u * (a.ox - a.x) + 6 * u * t * (b.ix - a.ox) + 3 * t * t * (b.x - b.ix);
        dy = 3 * u * u * (a.oy - a.y) + 6 * u * t * (b.iy - a.oy) + 3 * t * t * (b.y - b.iy);
        r = Math.abs(dy) / (Math.abs(dx) || 1e-6);
        if (r < 0.4) { cy = y / chp; f = cy - Math.floor(cy); g = f < 0.3 ? gMacron : f < 0.7 ? gDash : gUnder; }
        else if (r > 3) g = gBar;
        else g = dx * dy > 0 ? gBack : gSlash;
        plot(x, y, g, ((((k + t) * 7 + T * 2.5) % HUES) + HUES) % HUES | 0, 4);
      }
    }
    for (k = 0; k < P.length; k++) {
      b = P[k];
      plot(b.ix, b.iy, gO, 0, 4);
      plot(b.ox, b.oy, b.held ? gBigO : gO, 0, 5);
      plot(b.x, b.y, gHash, WHITE, 5);
      if (k === 1 || b.held) label(((b.ox / cwp) | 0) + 2, (b.oy / chp) | 0, 'x' + Math.round(b.ox / dpr) + ' y' + Math.round(b.oy / dpr), LAV, 3);
    }
  }

  function fBez(x, y, i) {
    var o = ov[i];
    if (o) { o -= 1; oG = o & 63; o = o >> 6; oH = (o / NL) | 0; oL = o % NL; return; }
    if ((x & 7) === 0 && (y & 3) === 0) { oG = (x & 31) === 0 && (y & 15) === 0 ? gPlus : gDot; oL = 1; oH = LAV; }
    else oL = -1;
  }

  /* spreads going by, numbered */
  function fPages(x, y) {
    var PH = 11, GY = 2, PW = 13, GX = 5, per = 2 * PW + 1 + GX;
    var band = Math.floor(y / (PH + GY)), ly = y - band * (PH + GY), sh, xo, sx, lx, k, right, col, s, pos, hh, len, edgeX, edgeY, lit;
    if (ly >= PH) { oL = -1; return; }
    sh = Math.floor(T * (1.6 + (band % 3) * 0.7)) * ((band & 1) ? 1 : -1) + band * 7;
    xo = x + sh; sx = Math.floor(xo / per); lx = xo - sx * per;
    if (lx > 2 * PW) { oL = -1; return; }
    k = (((sx + band * 13) % 480) + 480) % 480;
    right = lx > PW; col = right ? lx - PW : lx;
    edgeY = ly === 0 || ly === PH - 1; edgeX = lx === 0 || lx === PW || lx === 2 * PW;
    lit = ((((k * 2 + (right ? 1 : 0) - ((T * 5) | 0)) % 14) + 14) % 14) === 0;
    oH = lit ? 21 : 15; oL = lit ? 4 : 2;
    if (edgeY && edgeX) { oG = gPlus; return; }
    if (edgeY) { oG = gDash; return; }
    if (edgeX) { oG = gBar; return; }
    if (ly === PH - 2) {
      s = String(right ? k * 2 + 3 : k * 2 + 2);
      pos = right ? col - (PW - 1 - s.length) : col - 2;
      if (pos >= 0 && pos < s.length) { oG = g0 + (s.charCodeAt(pos) - 48); oH = 2; oL = 4; return; }
    } else if (ly >= 2 && ly <= PH - 4) {
      hh = hash(k * 2 + (right ? 1 : 0) + band * 977, ly);
      len = ly === 2 ? 3 + ((hh * 4) | 0) : 4 + ((hh * (PW - 6)) | 0);
      if (col >= 2 && col < 2 + len && hh > 0.12) { oG = ly === 2 ? gEq : gDash; oH = LAV; oL = lit ? 3 : 1; return; }
    }
    oL = -1;
  }

  var FN = { hero: 0, swirl: 1, agent: 2, bezier: 3, pages: 4, void: 5, hills: 6 };
  var secs = [], fid = [], tops = [], boxes = [];

  function collect() {
    var list = document.querySelectorAll('[data-field]'), k;
    secs = []; fid = [];
    for (k = 0; k < list.length; k++) { secs.push(list[k]); fid.push(FN[list[k].getAttribute('data-field')] || 0); }
    boxes = Array.prototype.slice.call(document.querySelectorAll('[data-solid]'));
  }

  function regAt(yb) {
    for (var k = secs.length - 1; k > 0; k--) if (tops[k] <= yb) return fid[k];
    return fid[0];
  }

  /* cells wholly under a solid box are not worked out or drawn */
  function solids() {
    var k, b, x0, x1, y0, y1, x, y, i;
    mask.fill(0);
    for (k = 0; k < boxes.length; k++) {
      b = boxes[k].getBoundingClientRect();
      if (b.bottom <= 0 || b.top >= vh || b.width < cssCw * 2) continue;
      x0 = Math.max(0, Math.ceil(b.left / cssCw)); x1 = Math.min(cols, Math.floor(b.right / cssCw));
      y0 = Math.max(0, Math.ceil(b.top / cssCh)); y1 = Math.min(rows, Math.floor(b.bottom / cssCh));
      for (y = y0; y < y1; y++) for (x = x0, i = y * cols + x0; x < x1; x++, i++) mask[i] = 1;
    }
  }

  /* ---------- a frame ---------- */

  var ema = 0, frames = 0;

  function draw(dt) {
    var t0 = performance.now(), n = secs.length, k, x, y, i, h, reg, rr, lo, seen = 0, d2, ddx, ddy, rd, nr, a;
    var W = canvas.width, H = canvas.height, sx0, sx1, sy0, sy1;

    for (k = 0; k < n; k++) tops[k] = secs[k].getBoundingClientRect().top / cssCh;
    for (k = 0; k < n; k++) if (tops[k] < rows + 7 && (k === n - 1 || tops[k + 1] > -7)) seen |= 1 << fid[k];

    begin();
    solids();
    placeS();
    if (!still) meStep(dt);
    if (seen & 4) { if (!still) agentStep(dt); } else ag.cx = -1;
    if (seen & 8) bezPrep(dt);

    for (x = 0; x < cols; x++) wob[x] = 2.2 * Math.sin(x * 0.11 + T * 0.5) + 1.3 * Math.sin(x * 0.037 - T * 0.31);
    for (y = 0; y < rows; y++) { lo = regAt(y - 6); rowReg[y] = lo === regAt(y + 6) ? lo : -1; }
    c1x = cols * 0.045 * (0.57 + 0.16 * Math.sin(T * 0.11)); c1y = rows * 0.09 * (0.47 + 0.2 * Math.cos(T * 0.09));
    c2x = cols * 0.045 * (0.3 + 0.2 * Math.cos(T * 0.07)); c2y = rows * 0.09 * (0.7 + 0.2 * Math.sin(T * 0.13));
    nr = rips.length;
    while (nr && T - rips[0].t > 2.4) { rips.shift(); nr--; }

    for (y = 0, i = 0; y < rows; y++) {
      rr = rowReg[y];
      for (x = 0; x < cols; x++, i++) {
        if (mask[i]) continue;
        h = Hh[i];
        oL = -1; oG = 0;
        reg = rr >= 0 ? rr : regAt(y + wob[x] + (h - 0.5) * 4);
        if (!(sOn && onS(x, y, i))) {
          switch (reg) {
            case 0: fHero(x, y); break;
            case 1: fSwirl(x, y); break;
            case 2: fAgent(x, y, i); break;
            case 3: fBez(x, y, i); break;
            case 4: fPages(x, y); break;
            case 5: fVoid(x, y, i); break;
            default: fHills(x, y);
          }
          ddx = x - me.x; ddy = (y - me.y) * 2; d2 = ddx * ddx + ddy * ddy;      // you carry a little light
          if (d2 < 150) {
            if (oL < 0) { if (reg === 5 && d2 < 90) { oG = RAW[((h * 7919 % 1) * RAW.length) | 0]; oH = LAV; oL = d2 < 25 ? 2 : d2 < 50 ? 1 : 0; } }
            else oL += d2 < 40 ? 2 : 1;
          }
          for (k = 0; k < nr; k++) {
            a = rips[k]; ddx = x - a.x; ddy = (y - a.y) * 2;
            rd = Math.sqrt(ddx * ddx + ddy * ddy) - (T - a.t) * 34;
            if (rd > -1.6 && rd < 1.6) { if (oL < 0) { oG = gDot; oH = WHITE; oL = 2; } else oL += 2; }
          }
        }
        if (oL < 0 || !oG) continue;
        if (oL > 5) oL = 5;
        put(x, y, oG, oH * NL + oL);
      }
    }

    if (ag.cx >= 0 && ag.cx < cols && ag.cy >= 0 && ag.cy < rows && !mask[ag.cy * cols + ag.cx] && regAt(ag.cy) === 2) solid(ag.cx, ag.cy, WHITE * NL + 5);
    for (k = 0; k < me.trail.length; k++) {
      a = me.trail[k];
      if (T - a.t > 0.5 || a.x < 0 || a.y < 0 || a.x >= cols || a.y >= rows || mask[a.y * cols + a.x]) continue;
      over(a.x, a.y, gDot, WHITE * NL + (T - a.t < 0.2 ? 4 : 2));
    }
    if (me.x >= 0 && me.y >= 0 && me.x < cols && me.y < rows && !mask[me.y * cols + me.x]) {
      over(me.x, me.y, gAt, WHITE * NL + 5);
    }
    end();

    k = performance.now() - t0;
    ema = ema ? ema * 0.9 + k * 0.1 : k;
    if (++frames % 30 === 0) {
      canvas.setAttribute('data-ms', ema.toFixed(1));
      if (!gl && !still && ema > 24 && coarse < 1.4 && frames > 60) { coarse *= 1.2; frames = 0; ema = 0; resize(); }   // 2D on a slow machine: bigger cells
    }
  }

  /* ---------- running ---------- */

  var raf = 0, last = 0, pending = false;

  function tick(now) {
    raf = 0;
    if (still || document.hidden) return;
    raf = requestAnimationFrame(tick);
    if (now - last < (document.hasFocus() ? 30 : 100)) return;                                   // thirty a second is plenty
    var dt = Math.min(0.1, (now - last) / 1000);
    last = now; T += dt;
    draw(dt);
  }
  function once() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(function () { pending = false; draw(0); });
  }
  function start() {
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    if (still) { T = 21.4; once(); }
    else if (!document.hidden) { last = performance.now() - 31; raf = requestAnimationFrame(tick); }
  }

  var resizeTimer = 0, lastW = 0, lastH = 0;
  function onResize() {
    var w = canvas.clientWidth, h = canvas.clientHeight;
    if (w === lastW && Math.abs(h - lastH) < 90) { vh = window.innerHeight; return; }   // a phone's address bar sliding away
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () { lastW = w; lastH = h; resize(); if (still) once(); }, 120);
  }

  collect();
  lastW = canvas.clientWidth; lastH = canvas.clientHeight;
  resize();
  start();

  window.addEventListener('resize', onResize);
  window.addEventListener('scroll', function () { if (still) once(); }, { passive: true });
  window.addEventListener('load', function () { if (still) once(); });
  document.addEventListener('visibilitychange', start);
  if (gl) {                                            // the context can be taken away and given back
    canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); if (raf) { cancelAnimationFrame(raf); raf = 0; } }, false);
    canvas.addEventListener('webglcontextrestored', function () { glr = initGL(); atlasKey = ''; if (glr) { resize(); start(); } }, false);
  }
  if (mq) {
    var onMq = function () { still = forced || mq.matches; resize(); start(); };
    if (mq.addEventListener) mq.addEventListener('change', onMq); else if (mq.addListener) mq.addListener(onMq);
  }
})();
