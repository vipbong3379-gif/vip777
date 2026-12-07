/* @@LOTTO_3D_START@@ */
/* ═══════════════════════════════════════════════════════════════
   🐸 황금 두꺼비 추첨기 — Three.js 3D 무대 + 2D Canvas 폴백
   · 투명한 유리 통 안에 1~45번 공 45개가 굴러다닌다
   · 황금 두꺼비가 두리번 → 혀 날름 → 꿀꺽 → 힘주기 → 💩 배출 × 6
   · WebGL 이 막힌 브라우저(피클 인앱 브라우저 등)에서는 같은 이야기를
     2D 캔버스로 그려 준다. 두 모드 모두 상태 머신은 하나다.
   ═══════════════════════════════════════════════════════════════ */

var ToadStage = (function () {
  var BALL_N = 45;

  var PHASES = [
    { id: "idle",    dur: 0.45, msg: "🐸 두리번두리번…" },
    { id: "look",    dur: 0.32, msg: "🎯 공을 노려본다" },
    { id: "tongue",  dur: 0.38, msg: "👅 혀 날름!" },
    { id: "retract", dur: 0.26, msg: "🌀 슬쩍 감아온다" },
    { id: "swallow", dur: 0.30, msg: "😋 꿀꺽!" },
    { id: "strain",  dur: 0.36, msg: "😤 힘주기…" },
    { id: "poop",    dur: 0.52, msg: "💩 퐁!" }
  ];
  var PHASE_INDEX = {};
  for (var pi = 0; pi < PHASES.length; pi++) PHASE_INDEX[PHASES[pi].id] = pi;

  function detectWebGL(canvas) {
    try {
      var probe = document.createElement("canvas");
      var gl = probe.getContext("webgl2") || probe.getContext("webgl") || probe.getContext("experimental-webgl");
      if (!gl) return false;
      return !!(canvas && canvas.getContext);
    } catch (e) { return false; }
  }

  function makeBallTexture(num, color) {
    var c = document.createElement("canvas");
    c.width = 128; c.height = 128;
    var g = c.getContext("2d");
    var grd = g.createRadialGradient(44, 38, 6, 64, 70, 78);
    grd.addColorStop(0, "#ffffff");
    grd.addColorStop(0.18, color);
    grd.addColorStop(0.82, color);
    grd.addColorStop(1, "rgba(0,0,0,0.42)");
    g.fillStyle = grd;
    g.beginPath(); g.arc(64, 64, 62, 0, Math.PI * 2); g.fill();
    g.strokeStyle = "rgba(255,255,255,0.5)"; g.lineWidth = 4;
    g.beginPath(); g.arc(64, 64, 58, 0, Math.PI * 2); g.stroke();
    g.fillStyle = num <= 10 || num >= 41 ? "#2a1f00" : "#ffffff";
    g.font = "bold 62px -apple-system, 'Noto Sans KR', sans-serif";
    g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(String(num), 64, 70);
    var t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 2;
    return t;
  }

  function build3D(canvas, hook, state) {
    var renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    var scene = new THREE.Scene();
    scene.background = null;
    scene.fog = new THREE.FogExp2(0x04120b, 0.035);

    var camera = new THREE.PerspectiveCamera(40, 1, 0.1, 120);
    var cam = { theta: 0.28, phi: 0.26, dist: 8.5, target: new THREE.Vector3(0, 1.58, 0.25) };

    /* ── 조명 ── */
    scene.add(new THREE.HemisphereLight(0xbfe8ff, 0x1a2f14, 0.55));
    var key = new THREE.DirectionalLight(0xfff0c0, 2.0);
    key.position.set(3.6, 7.5, 5.2);
    key.castShadow = true;
    key.shadow.mapSize.set(512, 512);
    key.shadow.camera.left = -6; key.shadow.camera.right = 6;
    key.shadow.camera.top = 8; key.shadow.camera.bottom = -3;
    key.shadow.bias = -0.0015;
    scene.add(key);
    var rim = new THREE.PointLight(0x6ee7a8, 14, 16);
    rim.position.set(-4.2, 3.6, -3.2);
    scene.add(rim);
    var gold = new THREE.PointLight(0xffc247, 26, 16);
    gold.position.set(-1.2, 3.4, 3.6);
    scene.add(gold);
    var fill = new THREE.PointLight(0xfff2d0, 12, 14);
    fill.position.set(-2.6, 2.2, 5.4);
    scene.add(fill);
    var toadFill = new THREE.PointLight(0xffd27a, 9, 7);
    toadFill.position.set(-1.1, 1.5, 3.9);
    scene.add(toadFill);
    var under = new THREE.PointLight(0x3fa7ff, 8, 12);
    under.position.set(2.5, 0.6, -2.5);
    scene.add(under);

    /* ── 별 · 바닥 ── */
    var starGeo = new THREE.BufferGeometry();
    var starPos = [];
    for (var s = 0; s < 260; s++) {
      var a = Math.random() * Math.PI * 2, r = 14 + Math.random() * 26, y = Math.random() * 22 - 3;
      starPos.push(Math.cos(a) * r, y, Math.sin(a) * r);
    }
    starGeo.setAttribute("position", new THREE.Float32BufferAttribute(starPos, 3));
    var stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xa9f7cf, size: 0.14, transparent: true, opacity: 0.75, depthWrite: false }));
    scene.add(stars);

    var floor = new THREE.Mesh(
      new THREE.CircleGeometry(8.4, 48),
      new THREE.MeshStandardMaterial({ color: 0x0a2418, roughness: 0.75, metalness: 0.15 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = 0;
    floor.receiveShadow = true;
    scene.add(floor);

    var halo = new THREE.Mesh(
      new THREE.RingGeometry(2.1, 2.5, 48),
      new THREE.MeshBasicMaterial({ color: 0x6ee7a8, transparent: true, opacity: 0.18, side: THREE.DoubleSide })
    );
    halo.rotation.x = -Math.PI / 2;
    halo.position.y = 0.012;
    scene.add(halo);

    /* ── 유리 통 ── */
    var jarGroup = new THREE.Group();
    jarGroup.position.set(0.45, 0, -0.55);
    scene.add(jarGroup);
    var glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xcdeeff, transparent: true, opacity: 0.16, roughness: 0.06,
      metalness: 0.0, clearcoat: 1.0, clearcoatRoughness: 0.08,
      side: THREE.DoubleSide, depthWrite: false, transmission: 0.0
    });
    var jar = new THREE.Mesh(new THREE.CylinderGeometry(2.25, 2.25, 3.7, 44, 1, true), glassMat);
    jar.position.y = 1.95;
    jarGroup.add(jar);
    var goldMat = new THREE.MeshStandardMaterial({ color: 0xffcf5c, roughness: 0.28, metalness: 0.9, emissive: 0x3a2400, emissiveIntensity: 0.4 });
    var topRim = new THREE.Mesh(new THREE.TorusGeometry(2.25, 0.075, 10, 48), goldMat);
    topRim.rotation.x = Math.PI / 2; topRim.position.y = 3.8; jarGroup.add(topRim);
    var botRim = new THREE.Mesh(new THREE.TorusGeometry(2.25, 0.06, 10, 48), goldMat);
    botRim.rotation.x = Math.PI / 2; botRim.position.y = 0.1; jarGroup.add(botRim);
    var baseDisc = new THREE.Mesh(new THREE.CylinderGeometry(2.35, 2.45, 0.14, 44), new THREE.MeshStandardMaterial({ color: 0x123024, roughness: 0.5, metalness: 0.4 }));
    baseDisc.position.y = 0.06; jarGroup.add(baseDisc);
    for (var gl = 0; gl < 3; gl++) {
      var strip = new THREE.Mesh(
        new THREE.CylinderGeometry(2.26, 2.26, 3.5, 4, 1, true, gl * 2.1, 0.10),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.07, side: THREE.DoubleSide, depthWrite: false })
      );
      strip.position.y = 1.95; jarGroup.add(strip);
    }

    /* ── 공 45개 ── */
    var ballGeo = new THREE.SphereGeometry(0.30, 14, 10);
    var ballMeshes = [];
    var ballPhysics = [];
    var jarCenter = new THREE.Vector3(0.45, 0, -0.55);
    for (var b = 1; b <= BALL_N; b++) {
      var col = (window.LottoCore ? window.LottoCore.ballColor(b) : "#ffd66b");
      var mat = new THREE.MeshStandardMaterial({
        map: makeBallTexture(b, col),
        roughness: 0.32, metalness: 0.22,
        emissive: new THREE.Color(col).multiplyScalar(0.10),
        emissiveIntensity: 0.7
      });
      var mesh = new THREE.Mesh(ballGeo, mat);
      mesh.castShadow = true;
      var ang = Math.random() * Math.PI * 2;
      var rad = Math.random() * 1.75;
      mesh.position.set(Math.cos(ang) * rad, 0.5 + Math.random() * 2.9, Math.sin(ang) * rad);
      jarGroup.add(mesh);
      ballMeshes.push(mesh);
      ballPhysics.push({
        v: new THREE.Vector3((Math.random() - 0.5) * 1.6, (Math.random() - 0.5) * 1.2, (Math.random() - 0.5) * 1.6),
        spin: new THREE.Vector3(Math.random(), Math.random(), Math.random()).multiplyScalar(2)
      });
    }

    /* ── 황금 두꺼비 ── */
    var toad = new THREE.Group();
    toad.position.set(-1.15, 0, 2.15);
    toad.scale.setScalar(0.66);
    toad.rotation.y = 0.22;
    scene.add(toad);

    var toadGold = new THREE.MeshStandardMaterial({ color: 0xffcb3d, roughness: 0.34, metalness: 0.62, emissive: 0x7a4a00, emissiveIntensity: 0.55 });
    var toadLight = new THREE.MeshStandardMaterial({ color: 0xffe9a8, roughness: 0.4, metalness: 0.45, emissive: 0x4a2c00, emissiveIntensity: 0.45 });
    var darkGold = new THREE.MeshStandardMaterial({ color: 0xc98f1e, roughness: 0.4, metalness: 0.85 });

    var pad = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.25, 0.12, 24), new THREE.MeshStandardMaterial({ color: 0x1f6b3a, roughness: 0.7, metalness: 0.1 }));
    pad.position.set(-1.15, 0.07, 2.15);
    pad.receiveShadow = true;
    scene.add(pad);

    var body = new THREE.Mesh(new THREE.SphereGeometry(1.0, 32, 24), toadGold);
    body.scale.set(1.16, 0.82, 1.0);
    body.position.y = 0.86;
    body.castShadow = true;
    toad.add(body);

    var belly = new THREE.Mesh(new THREE.SphereGeometry(0.78, 28, 20), toadLight);
    belly.scale.set(1.0, 0.72, 0.7);
    belly.position.set(0, 0.72, 0.5);
    toad.add(belly);

    var head = new THREE.Mesh(new THREE.SphereGeometry(0.66, 30, 22), toadGold);
    head.scale.set(1.12, 0.9, 0.95);
    head.position.set(0, 1.44, 0.42);
    head.castShadow = true;
    toad.add(head);

    var eyeL = new THREE.Mesh(new THREE.SphereGeometry(0.27, 20, 16), new THREE.MeshStandardMaterial({ color: 0xfffbe8, roughness: 0.25, metalness: 0.1 }));
    eyeL.position.set(-0.34, 1.90, 0.30); toad.add(eyeL);
    var eyeR = eyeL.clone(); eyeR.position.x = 0.34; toad.add(eyeR);
    var pupL = new THREE.Mesh(new THREE.SphereGeometry(0.135, 16, 12), new THREE.MeshStandardMaterial({ color: 0x1a1200, roughness: 0.2 }));
    pupL.position.set(-0.34, 1.93, 0.47); toad.add(pupL);
    var pupR = pupL.clone(); pupR.position.x = 0.34; toad.add(pupR);
    var glintL = new THREE.Mesh(new THREE.SphereGeometry(0.036, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    glintL.position.set(-0.30, 1.98, 0.56); toad.add(glintL);
    var glintR = glintL.clone(); glintR.position.x = 0.38; toad.add(glintR);

    /* 입 (웃는 곡선) */
    var mouth = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.036, 8, 24, Math.PI), new THREE.MeshStandardMaterial({ color: 0x6b3d00, roughness: 0.5, metalness: 0.3 }));
    mouth.position.set(0, 1.30, 0.99);
    mouth.rotation.set(Math.PI * 0.5, 0, 0);
    toad.add(mouth);

    /* 콧구멍 */
    var nostrilGeo = new THREE.SphereGeometry(0.035, 8, 8);
    var nostrilMat = new THREE.MeshStandardMaterial({ color: 0x5a3800 });
    var n1 = new THREE.Mesh(nostrilGeo, nostrilMat); n1.position.set(-0.12, 1.50, 1.02); toad.add(n1);
    var n2 = n1.clone(); n2.position.x = 0.12; toad.add(n2);

    /* 앞다리 · 뒷다리 */
    function makeLeg(x, z, s) {
      var g = new THREE.Group();
      var thigh = new THREE.Mesh(new THREE.SphereGeometry(0.30, 16, 12), toadGold);
      thigh.scale.set(1.0, 0.72, 1.35);
      thigh.position.set(0, 0.34, 0);
      g.add(thigh);
      var foot = new THREE.Mesh(new THREE.SphereGeometry(0.24, 14, 10), toadLight);
      foot.scale.set(1.2, 0.45, 1.5);
      foot.position.set(0, 0.14, 0.32);
      g.add(foot);
      g.position.set(x, 0.12, z);
      g.scale.setScalar(s);
      return g;
    }
    var legFL = makeLeg(-0.70, 0.66, 1.0); toad.add(legFL);
    var legFR = makeLeg(0.70, 0.66, 1.0); toad.add(legFR);
    var legBL = makeLeg(-0.94, -0.22, 1.15); toad.add(legBL);
    var legBR = makeLeg(0.94, -0.22, 1.15); toad.add(legBR);

    /* 등 혹 */
    var wartMat = new THREE.MeshStandardMaterial({ color: 0xe0a92a, roughness: 0.45, metalness: 0.8 });
    var wartGeo = new THREE.SphereGeometry(0.105, 10, 8);
    var wartPos = [[-0.5, 1.5, -0.28], [0.42, 1.46, -0.34], [0, 1.62, -0.16], [-0.72, 1.18, -0.30], [0.66, 1.16, -0.26], [0.12, 1.72, -0.05]];
    for (var w = 0; w < wartPos.length; w++) {
      var wart = new THREE.Mesh(wartGeo, wartMat);
      wart.position.set(wartPos[w][0], wartPos[w][1], wartPos[w][2]);
      toad.add(wart);
    }

    /* 왕관 같은 황금 장식 */
    var crown = new THREE.Mesh(new THREE.TorusGeometry(0.30, 0.045, 8, 24), goldMat);
    crown.rotation.x = Math.PI / 2;
    crown.position.set(0, 2.04, 0.16);
    toad.add(crown);

    /* 혀 */
    var tongueGroup = new THREE.Group();
    scene.add(tongueGroup);
    var tongueMat = new THREE.MeshStandardMaterial({ color: 0xff6f96, roughness: 0.42, metalness: 0.1, emissive: 0x5c0018, emissiveIntensity: 0.4 });
    var tongue = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.13, 1, 10, 1, true), tongueMat);
    tongueGroup.add(tongue);
    var tip = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 10), tongueMat);
    tongueGroup.add(tip);
    tongueGroup.visible = false;

    /* 💩 파티클 */
    var poopMat = new THREE.MeshStandardMaterial({ color: 0x6a4a22, roughness: 0.85 });
    var poopGroup = new THREE.Group();
    scene.add(poopGroup);
    var poopBits = [];
    for (var pb = 0; pb < 10; pb++) {
      var bit = new THREE.Mesh(new THREE.SphereGeometry(0.09 + Math.random() * 0.05, 8, 6), poopMat);
      bit.visible = false;
      poopGroup.add(bit);
      poopBits.push({ mesh: bit, v: new THREE.Vector3(), life: 0 });
    }
    var stinkMat = new THREE.MeshBasicMaterial({ color: 0x9bff9b, transparent: true, opacity: 0.35 });
    var stink = new THREE.Group();
    scene.add(stink);
    var stinkBits = [];
    for (var sb = 0; sb < 5; sb++) {
      var ring = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.02, 6, 16), stinkMat.clone());
      ring.visible = false;
      stink.add(ring);
      stinkBits.push({ mesh: ring, life: 0, dir: sb });
    }

    /* 반짝이 */
    var sparkMat = new THREE.PointsMaterial({ color: 0xffe08a, size: 0.12, transparent: true, opacity: 0.9, depthWrite: false });
    var sparkGeo = new THREE.BufferGeometry();
    var sparkArr = [];
    for (var sp = 0; sp < 60; sp++) sparkArr.push((Math.random() - 0.5) * 4, Math.random() * 3.6, (Math.random() - 0.5) * 4);
    sparkGeo.setAttribute("position", new THREE.Float32BufferAttribute(sparkArr, 3));
    var sparks = new THREE.Points(sparkGeo, sparkMat);
    sparks.position.set(-0.4, 0.5, 1.4);
    scene.add(sparks);

    /* 황금 받침대 (배출된 공 자리) */
    var trayPlate = new THREE.Mesh(new THREE.CylinderGeometry(1.9, 1.95, 0.09, 32), new THREE.MeshStandardMaterial({ color: 0x2a1c06, roughness: 0.4, metalness: 0.7 }));
    trayPlate.position.set(0.78, 0.05, 2.35);
    trayPlate.scale.set(1.05, 1, 0.7);
    scene.add(trayPlate);

    var ejectedMeshes = [];

    /* ── 카메라 · 입력 ── */
    function updateCamera() {
      var x = cam.target.x + cam.dist * Math.sin(cam.theta) * Math.cos(cam.phi);
      var y = cam.target.y + cam.dist * Math.sin(cam.phi);
      var z = cam.target.z + cam.dist * Math.cos(cam.theta) * Math.cos(cam.phi);
      camera.position.set(x, y, z);
      camera.lookAt(cam.target);
    }
    updateCamera();

    var pointers = {};
    var drag = null;
    var pinchStart = 0;
    canvas.style.touchAction = "none";

    canvas.addEventListener("pointerdown", function (e) {
      pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      if (Object.keys(pointers).length === 1) drag = { x: e.clientX, y: e.clientY, theta: cam.theta, phi: cam.phi };
      if (Object.keys(pointers).length === 2) {
        var ids = Object.keys(pointers);
        pinchStart = Math.hypot(pointers[ids[0]].x - pointers[ids[1]].x, pointers[ids[0]].y - pointers[ids[1]].y);
      }
      try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    });
    canvas.addEventListener("pointermove", function (e) {
      if (!pointers[e.pointerId]) return;
      pointers[e.pointerId].x = e.clientX; pointers[e.pointerId].y = e.clientY;
      var ids = Object.keys(pointers);
      if (ids.length >= 2) {
        var d = Math.hypot(pointers[ids[0]].x - pointers[ids[1]].x, pointers[ids[0]].y - pointers[ids[1]].y);
        if (pinchStart > 0) cam.dist = Math.max(4.6, Math.min(14, cam.dist * (pinchStart / Math.max(d, 1))));
        pinchStart = d;
        updateCamera();
        return;
      }
      if (drag) {
        cam.theta = drag.theta - (e.clientX - drag.x) * 0.008;
        cam.phi = Math.max(0.04, Math.min(1.15, drag.phi + (e.clientY - drag.y) * 0.005));
        updateCamera();
      }
    });
    function releasePointer(e) {
      delete pointers[e.pointerId];
      if (Object.keys(pointers).length === 0) { drag = null; pinchStart = 0; }
    }
    canvas.addEventListener("pointerup", releasePointer);
    canvas.addEventListener("pointercancel", releasePointer);
    canvas.addEventListener("wheel", function (e) {
      e.preventDefault();
      cam.dist = Math.max(4.6, Math.min(14, cam.dist + e.deltaY * 0.006));
      updateCamera();
    }, { passive: false });

    /* ── 상태 (create() 와 공유) ── */
    state.headYaw = 0; state.headYawTarget = 0; state.blink = 0;
    var raf = null;

    function ballIndexFor(num) { return num - 1; }

    function pickTarget(number) {
      state.targetBall = ballMeshes[ballIndexFor(number)];
      state.headYawTarget = Math.atan2(
        state.targetBall.position.x - toad.position.x,
        state.targetBall.position.z - toad.position.z + 3
      );
    }

    function spawnPoop() {
      for (var i = 0; i < poopBits.length; i++) {
        var p = poopBits[i];
        p.mesh.visible = true;
        p.mesh.position.set(toad.position.x + (Math.random() - 0.5) * 0.5, 0.65, toad.position.z - 0.8);
        p.v.set((Math.random() - 0.5) * 1.6, 1.6 + Math.random() * 1.6, -0.9 - Math.random() * 1.2);
        p.life = 1.0;
      }
      for (var k = 0; k < stinkBits.length; k++) {
        var s2 = stinkBits[k];
        s2.mesh.visible = true;
        s2.life = 1.0;
        s2.mesh.position.set(toad.position.x + (Math.random() - 0.5) * 0.6, 0.9 + Math.random() * 0.6, toad.position.z - 0.7);
      }
    }

    function ejectBall(number, idx) {
      var col = window.LottoCore ? window.LottoCore.ballColor(number) : "#ffd66b";
      var m = new THREE.Mesh(ballGeo, new THREE.MeshStandardMaterial({
        map: makeBallTexture(number, col), roughness: 0.3, metalness: 0.2,
        emissive: new THREE.Color(col).multiplyScalar(0.35), emissiveIntensity: 1.0
      }));
      m.scale.setScalar(0.96);
      m.position.set(toad.position.x, 0.8, toad.position.z - 0.9);
      scene.add(m);
      ejectedMeshes.push({ mesh: m, t: 0, from: m.position.clone(), to: new THREE.Vector3(-0.05 + idx * 0.34, 0.28, 2.35) });
      spawnPoop();
    }

    function updatePhysics(dt, excite) {
      var R = 1.92;
      for (var i = 0; i < ballMeshes.length; i++) {
        var m = ballMeshes[i], ph = ballPhysics[i];
        ph.v.y -= 2.4 * dt;
        if (excite) {
          ph.v.x += (Math.random() - 0.5) * 2.2 * dt;
          ph.v.z += (Math.random() - 0.5) * 2.2 * dt;
          ph.v.y += Math.random() * 1.6 * dt;
        }
        m.position.x += ph.v.x * dt;
        m.position.z += ph.v.z * dt;
        m.position.y += ph.v.y * dt;
        var rr = Math.hypot(m.position.x, m.position.z);
        if (rr > R) {
          var nx = m.position.x / (rr || 1), nz = m.position.z / (rr || 1);
          m.position.x = nx * R; m.position.z = nz * R;
          var dot = ph.v.x * nx + ph.v.z * nz;
          ph.v.x -= 2 * dot * nx; ph.v.z -= 2 * dot * nz;
          ph.v.x *= -0.55; ph.v.z *= -0.55;
        }
        if (m.position.y < 0.36) { m.position.y = 0.36; ph.v.y = Math.abs(ph.v.y) * 0.52 + 0.3; }
        if (m.position.y > 3.42) { m.position.y = 3.42; ph.v.y = -Math.abs(ph.v.y) * 0.55; }
        ph.v.multiplyScalar(1 - 0.6 * dt);
        m.rotation.x += ph.spin.x * dt; m.rotation.y += ph.spin.y * dt; m.rotation.z += ph.spin.z * dt;
      }
    }

    function updateToad(dt, time) {
      var bob = Math.sin(time * 2.1) * 0.035;
      toad.position.y = bob + (state.hop || 0) - state.squat * 0.16;
      toad.scale.set(0.66 * (1 + state.belly * 0.06), 0.66 * (1 + state.belly * 0.04 - state.squat * 0.05), 0.66);
      state.headYaw += (state.headYawTarget - state.headYaw) * Math.min(1, dt * 5);
      head.rotation.y = state.headYaw * 0.7;
      eyeL.position.x = -0.34 + state.headYaw * 0.10;
      eyeR.position.x = 0.34 + state.headYaw * 0.10;
      pupL.position.x = -0.34 + state.headYaw * 0.16;
      pupR.position.x = 0.34 + state.headYaw * 0.16;
      glintL.position.x = -0.30 + state.headYaw * 0.16;
      glintR.position.x = 0.38 + state.headYaw * 0.16;
      mouth.rotation.z = 0;
      mouth.scale.setScalar(1 + state.mouth * 0.5);
      belly.scale.set(1.0 + state.belly * 0.10, 0.72 + state.belly * 0.09, 0.7 + state.belly * 0.12);
      if (state.blink > 0) {
        eyeL.scale.y = Math.max(0.12, state.blink);
        eyeR.scale.y = Math.max(0.12, state.blink);
      } else {
        eyeL.scale.y = 1; eyeR.scale.y = 1;
      }
      var jitter = state.shake > 0 ? (Math.random() - 0.5) * state.shake * 0.06 : 0;
      toad.position.x = -1.15 + jitter;
    }

    function updateTongue(progress, retract) {
      if (!state.targetBall) { tongueGroup.visible = false; return; }
      var from = new THREE.Vector3(toad.position.x, 1.16 + toad.position.y, toad.position.z + 0.72);
      var to = state.targetBall.position.clone().add(jarGroup.position);
      var dist = from.distanceTo(to);
      var len = retract ? 0 : dist * progress;
      if (len < 0.05) { tongueGroup.visible = false; return; }
      tongueGroup.visible = true;
      var dir = new THREE.Vector3().subVectors(to, from).normalize();
      var end = from.clone().add(dir.clone().multiplyScalar(len));
      var mid = from.clone().add(end).multiplyScalar(0.5);
      tongue.position.copy(mid);
      tongue.scale.set(1, len, 1);
      tongue.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      tip.position.copy(end);
    }

    function render(time) {
      dt = Math.min(0.05, dt);
      updateToad(dt, time);
      updatePhysics(dt, state.running && state.phase !== "idle");
      /* 배출된 공 이동 */
      for (var i = 0; i < ejectedMeshes.length; i++) {
        var e = ejectedMeshes[i];
        e.t = Math.min(1, e.t + dt * 1.6);
        var p = e.t;
        e.mesh.position.x = e.from.x + (e.to.x - e.from.x) * p;
        e.mesh.position.z = e.from.z + (e.to.z - e.from.z) * p;
        e.mesh.position.y = e.from.y + (e.to.y - e.from.y) * p + Math.sin(p * Math.PI) * 1.3;
        if (e.t < 1) { e.mesh.rotation.x += dt * 6; e.mesh.rotation.z += dt * 4; }
        else {
          /* 배출된 공은 트레이(HTML 점수판)로 사라진다 — 화면에 쌓이지 않는다 */
          e.mesh.visible = false;
          e.mesh.scale.setScalar(0.01);
        }
      }
      /* 💩 파티클 */
      for (var j = 0; j < poopBits.length; j++) {
        var b2 = poopBits[j];
        if (b2.life <= 0) continue;
        b2.life -= dt * 0.9;
        b2.v.y -= 7 * dt;
        b2.mesh.position.addScaledVector(b2.v, dt);
        b2.mesh.visible = b2.life > 0;
        b2.mesh.scale.setScalar(0.4 + b2.life * 0.8);
      }
      for (var k = 0; k < stinkBits.length; k++) {
        var st = stinkBits[k];
        if (st.life <= 0) continue;
        st.life -= dt * 1.1;
        st.mesh.visible = st.life > 0;
        st.mesh.position.y += dt * 1.4;
        st.mesh.scale.setScalar(1 + (1 - st.life) * 2.2);
        st.mesh.rotation.z += dt * 2;
        st.mesh.material.opacity = Math.max(0, st.life * 0.4);
      }
      sparks.rotation.y = time * 0.25;
      halo.material.opacity = 0.12 + Math.sin(time * 1.7) * 0.05;
      if (state.phase === "tongue") updateTongue(state.t / PHASES[PHASE_INDEX.tongue].dur, false);
      else if (state.phase === "retract") updateTongue(1, true);
      else if (state.phase !== "swallow") tongueGroup.visible = false;

      renderer.render(scene, camera);
    }

    var dt = 0.016;

    function resize() {
      var w = canvas.clientWidth || 360;
      var h = canvas.clientHeight || 240;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
    if (typeof ResizeObserver !== "undefined") {
      var ro = new ResizeObserver(resize);
      ro.observe(canvas);
    }
    resize();

    var last = 0;
    function loop(now) {
      raf = requestAnimationFrame(loop);
      if (!last) last = now;
      dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      hook.tick(dt);
      render(now / 1000);
    }
    raf = requestAnimationFrame(loop);

    return {
      mode: "3d",
      scene: scene, camera: camera,
      updateCamera: updateCamera,
      setCamera: function (theta, phi, dist) { cam.theta = theta; cam.phi = phi; cam.dist = dist; updateCamera(); },
      pickTarget: pickTarget,
      ejectBall: ejectBall,
      resetEjected: function () {
        for (var i = 0; i < ejectedMeshes.length; i++) scene.remove(ejectedMeshes[i].mesh);
        ejectedMeshes.length = 0;
      },
      resize: resize,
      dispose: function () {
        if (raf) cancelAnimationFrame(raf);
        renderer.dispose();
      }
    };
  }

  /* ═══════════════ 2D 폴백 ═══════════════ */
  function build2D(canvas, hook, state) {
    var ctx = canvas.getContext("2d");
    var W = 0, H = 0, dpr = Math.min(window.devicePixelRatio || 1, 2);
    function resize() {
      W = canvas.clientWidth || 360;
      H = canvas.clientHeight || 240;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    resize();
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(resize).observe(canvas);

    var jar = { cx: W * 0.64, cy: H * 0.44, r: Math.min(W * 0.235, H * 0.44), h: Math.min(H * 0.64, 172) };
    var balls = [];
    var colors = ["#fbc400", "#69c8f2", "#ff7272", "#aaaaaa", "#b0d840"];
    function colorFor(n) { return colors[n <= 10 ? 0 : n <= 20 ? 1 : n <= 30 ? 2 : n <= 40 ? 3 : 4]; }
    for (var i = 1; i <= 45; i++) {
      balls.push({
        n: i, x: (Math.random() - 0.5) * 1.4, y: (Math.random() - 0.5) * 1.4,
        vx: (Math.random() - 0.5) * 1.4, vy: (Math.random() - 0.5) * 1.4,
        r: 7.2 + Math.random() * 0.5
      });
    }
    state.headTurn = state.headTurn || 0;
    state.hop = state.hop || 0;
    var ejected = [];
    var poopDots = [];

    function draw(time) {
      ctx.clearRect(0, 0, W, H);
      /* 별 */
      for (var s = 0; s < 26; s++) {
        var sx = ((s * 71) % 100) / 100 * W;
        var sy = ((s * 37) % 100) / 100 * H * 0.9;
        ctx.globalAlpha = 0.15 + 0.25 * Math.abs(Math.sin(time * 0.8 + s));
        ctx.fillStyle = "#a9f7cf";
        ctx.fillRect(sx, sy, 1.6, 1.6);
      }
      ctx.globalAlpha = 1;
      /* 받침 */
      ctx.fillStyle = "rgba(30,90,55,0.20)";
      ctx.beginPath(); ctx.ellipse(jar.cx, jar.cy + jar.h * 0.52, jar.r * 1.18, 9, 0, 0, Math.PI * 2); ctx.fill();
      /* 유리 통 */
      var top = jar.cy - jar.h / 2, bottom = jar.cy + jar.h / 2;
      var g = ctx.createLinearGradient(jar.cx - jar.r, top, jar.cx + jar.r, bottom);
      g.addColorStop(0, "rgba(160,230,255,0.12)");
      g.addColorStop(0.45, "rgba(200,245,255,0.04)");
      g.addColorStop(1, "rgba(120,200,255,0.14)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(jar.cx - jar.r, top);
      ctx.lineTo(jar.cx - jar.r, bottom);
      ctx.quadraticCurveTo(jar.cx, bottom + 10, jar.cx + jar.r, bottom);
      ctx.lineTo(jar.cx + jar.r, top);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = "rgba(180,240,255,0.36)";
      ctx.lineWidth = 2;
      ctx.stroke();
      /* 황금 테두리 */
      ctx.strokeStyle = "rgba(255,207,92,0.85)";
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.ellipse(jar.cx, top, jar.r, 7, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = "rgba(255,207,92,0.55)";
      ctx.beginPath(); ctx.ellipse(jar.cx, bottom, jar.r, 7, 0, 0, Math.PI * 2); ctx.stroke();

      /* 공 */
      for (var i = 0; i < balls.length; i++) {
        var b = balls[i];
        b.vx += (Math.random() - 0.5) * (state.running ? 1.6 : 0.35) * 0.16;
        b.vy += (Math.random() - 0.5) * (state.running ? 1.6 : 0.35) * 0.16 + 0.010;
        b.x += b.vx * 0.008; b.y += b.vy * 0.008;
        var lim = 1 - b.r / (jar.r * 1.1);
        if (b.x < -lim) { b.x = -lim; b.vx = Math.abs(b.vx) * 0.7; }
        if (b.x > lim) { b.x = lim; b.vx = -Math.abs(b.vx) * 0.7; }
        if (b.y < -0.95) { b.y = -0.95; b.vy = Math.abs(b.vy) * 0.86 + 0.05; }
        if (b.y > 0.95) { b.y = 0.95; b.vy = -Math.abs(b.vy) * 0.86 - 0.02; }
        b.vx *= 0.995; b.vy *= 0.997;
        var bx = jar.cx + b.x * jar.r * 1.05;
        var by = jar.cy + b.y * (jar.h * 0.45);
        var rg = ctx.createRadialGradient(bx - b.r * 0.35, by - b.r * 0.4, b.r * 0.15, bx, by, b.r);
        rg.addColorStop(0, "#ffffff");
        rg.addColorStop(0.28, colorFor(b.n));
        rg.addColorStop(1, "rgba(0,0,0,0.45)");
        ctx.fillStyle = rg;
        ctx.beginPath(); ctx.arc(bx, by, b.r, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = b.n <= 10 || b.n >= 41 ? "#2a1f00" : "#ffffff";
        ctx.font = "bold 9px sans-serif";
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(String(b.n), bx, by + 0.5);
        if (state.phase === "look" && b.n === state.current) {
          ctx.strokeStyle = "rgba(255,230,140," + (0.4 + 0.4 * Math.sin(time * 12)) + ")";
          ctx.lineWidth = 2.4;
          ctx.beginPath(); ctx.arc(bx, by, b.r + 4, 0, Math.PI * 2); ctx.stroke();
        }
        if (state.phase === "tongue" && b.n === state.current) {
          ctx.strokeStyle = "#ff7a9c";
          ctx.lineWidth = 4;
          ctx.beginPath();
          var tx = toad.x + 6, ty = toad.y - 26;
          ctx.moveTo(tx, ty);
          ctx.quadraticCurveTo((tx + bx) / 2, (ty + by) / 2 - 26 * Math.sin(state.t * 9), bx, by);
          ctx.stroke();
        }
      }

      /* 💩 (두꺼비 뒤에서 떨어진다) */
      for (var p = poopDots.length - 1; p >= 0; p--) {
        var pd = poopDots[p];
        pd.life -= 0.012;
        pd.vy += 0.30;
        pd.x += pd.vx; pd.y += pd.vy;
        ctx.globalAlpha = Math.max(0, Math.min(0.9, pd.life));
        ctx.fillStyle = "#6a4a22";
        ctx.beginPath(); ctx.arc(pd.x, pd.y, pd.r, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = 1;
        if (pd.life <= 0) poopDots.splice(p, 1);
      }
      /* 두꺼비 */
      drawToad(time);
      /* 배출된 공 */
      for (var e = 0; e < ejected.length; e++) {
        var eb = ejected[e];
        eb.t = Math.min(1, eb.t + 0.035);
        var ex = eb.x0 + (eb.x1 - eb.x0) * eb.t;
        var ey = eb.y0 + (eb.y1 - eb.y0) * eb.t - Math.sin(eb.t * Math.PI) * 34;
        ctx.fillStyle = colorFor(eb.n);
        ctx.beginPath(); ctx.arc(ex, ey, 9.5, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = eb.n <= 10 || eb.n >= 41 ? "#2a1f00" : "#fff";
        ctx.font = "bold 10px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(String(eb.n), ex, ey + 0.5);
      }
    }

    var toad = { x: 0, y: 0 };
    function drawToad(time) {
      toad.x = W * 0.24;
      toad.y = H * 0.66 + Math.sin(time * 2.1) * 2.4 + state.squat * 7;
      var x = toad.x, y = toad.y - (state.hop || 0) * 46;
      var belly = 1 + state.belly * 0.08;
      /* 그림자 */
      ctx.fillStyle = "rgba(0,0,0,0.35)";
      ctx.beginPath(); ctx.ellipse(x, y + 40, 34, 7, 0, 0, Math.PI * 2); ctx.fill();
      /* 뒷다리 */
      ctx.fillStyle = "#d9a52c";
      ctx.beginPath(); ctx.ellipse(x - 26, y + 30, 15, 9, -0.3, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(x + 26, y + 30, 15, 9, 0.3, 0, Math.PI * 2); ctx.fill();
      /* 몸통 */
      var bodyG = ctx.createRadialGradient(x - 10, y - 14, 4, x, y, 40);
      bodyG.addColorStop(0, "#ffe89a");
      bodyG.addColorStop(0.45, "#ffcf4d");
      bodyG.addColorStop(1, "#b87d12");
      ctx.fillStyle = bodyG;
      ctx.beginPath(); ctx.ellipse(x, y + 8, 32 * belly, 26 * belly, 0, 0, Math.PI * 2); ctx.fill();
      /* 배 */
      ctx.fillStyle = "rgba(255,240,190,0.75)";
      ctx.beginPath(); ctx.ellipse(x, y + 16, 21, 15, 0, 0, Math.PI * 2); ctx.fill();
      /* 머리 */
      ctx.fillStyle = bodyG;
      ctx.beginPath(); ctx.ellipse(x + state.headTurn * 4, y - 18, 27, 21, 0, 0, Math.PI * 2); ctx.fill();
      /* 눈 */
      var eyeY = y - 30;
      var blink = state.blink > 0 ? Math.max(0.12, state.blink) : 1;
      for (var s = -1; s <= 1; s += 2) {
        ctx.fillStyle = "#fffbe8";
        ctx.beginPath(); ctx.ellipse(x + s * 13, eyeY, 8, 8 * blink, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#1a1200";
        ctx.beginPath(); ctx.arc(x + s * 13 + state.headTurn * 3, eyeY, 3.6 * blink, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#fff";
        ctx.beginPath(); ctx.arc(x + s * 13 - 1 + state.headTurn * 3, eyeY - 1.4, 1.2, 0, Math.PI * 2); ctx.fill();
      }
      /* 입 */
      ctx.strokeStyle = "#6b3d00"; ctx.lineWidth = 2.3;
      var open = state.mouth * 6;
      ctx.beginPath();
      ctx.arc(x + state.headTurn * 4, y - 12, 9, 0.15, Math.PI - 0.15);
      ctx.stroke();
      if (open > 0.4) {
        ctx.fillStyle = "#5a1010";
        ctx.beginPath(); ctx.ellipse(x + state.headTurn * 4, y - 9, 7, open * 0.7, 0, 0, Math.PI * 2); ctx.fill();
      }
      /* 혀 */
      if (state.phase === "tongue" && state.target) {
        var tx = jar.cx + state.target.x * jar.r * 1.05;
        var ty = jar.cy + state.target.y * (jar.h * 0.45);
        var mx = (x + tx) / 2, my = (y - 14 + ty) / 2;
        ctx.strokeStyle = "#ff7a9c"; ctx.lineWidth = 4.2; ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(x + state.headTurn * 4, y - 12);
        ctx.quadraticCurveTo(mx + 8, my - 20, tx, ty);
        ctx.stroke();
        ctx.lineCap = "butt";
      }
      /* 왕관 */
      ctx.strokeStyle = "#ffdf7a"; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.ellipse(x + state.headTurn * 4, y - 38, 10, 3.5, 0, 0, Math.PI * 2); ctx.stroke();
    }

    var lastT = 0;
    var raf = null;
    function loop(now) {
      raf = requestAnimationFrame(loop);
      var t = now / 1000;
      var dt = lastT ? Math.min(0.05, t - lastT) : 0.016;
      lastT = t;
      hook.tick(dt);
      draw(t);
    }
    raf = requestAnimationFrame(loop);

    return {
      mode: "2d",
      pickTarget: function (number) {
        state.target = balls[number - 1];
        state.numbers = state.numbers;
      },
      ejectBall: function (number, idx) {
        ejected.push({
          n: number, t: 0,
          x0: toad.x, y0: toad.y - 8,
          x1: W * 0.5 + (idx - 2.5) * 26, y1: H - 26
        });
        for (var i = 0; i < 8; i++) {
          poopDots.push({
            x: toad.x + (Math.random() - 0.5) * 14, y: toad.y + 34,
            vx: (Math.random() - 0.5) * 2.2, vy: 0.4 + Math.random() * 1.4,
            r: 1.6 + Math.random() * 2.2, life: 0.85
          });
        }
      },
      resetEjected: function () { ejected.length = 0; poopDots.length = 0; },
      setCamera: function () {},
      resize: resize,
      dispose: function () { if (raf) cancelAnimationFrame(raf); }
    };
  }

  /* ═══════════════ 공통 상태 머신 ═══════════════ */
  function create(canvas, opts) {
    opts = opts || {};
    var listeners = opts.onEvent || function () {};
    var renderer = null;
    var mode = "3d";
    var mode = "3d";
    var state = {
      phase: "idle", t: 0, step: -1, numbers: [], running: false,
      belly: 0, squat: 0, mouth: 0, blink: 0, headTurn: 0, shake: 0,
      done: false, speed: 1, current: 0, targetBall: null, target: null, hop: 0
    };
    var currentIndex = 0;
    var ejectIndex = 0;

    var hook = {
      tick: function (dt) {
        if (!state.running) {
          state.blink = Math.max(0, Math.sin(Date.now() / 2600) > 0.985 ? 0.2 : 0);
          return;
        }
        var ph = PHASES[PHASE_INDEX[state.phase]];
        var dur = ph.dur / state.speed;
        state.t += dt;
        var p = Math.min(1, state.t / dur);
        /* 상태별 몸짓 */
        if (state.phase === "idle") {
          state.headTurn = Math.sin(state.t * 5) * 0.8;
          state.mouth = 0; state.squat = 0;
        } else if (state.phase === "look") {
          state.headTurn = Math.sin(state.t * 9) * 0.25;
          state.mouth = 0.1;
          state.hop = Math.sin(p * Math.PI) * 0.26;   /* 깡충! */
        } else if (state.phase === "tongue") {
          state.mouth = 1; state.headTurn = 0.5; state.hop = 0;
        } else if (state.phase === "retract") {
          state.mouth = 0.4;
        } else if (state.phase === "swallow") {
          state.mouth = 1 - p;
          state.belly = Math.min(1, 0.35 + p * 0.65);
        } else if (state.phase === "strain") {
          state.squat = Math.sin(p * Math.PI) * 0.9;
          state.mouth = 0.6;
          state.shake = p;
        } else if (state.phase === "poop") {
          state.squat = 0.5;
          state.mouth = 0;
          state.belly = Math.max(0, 1 - p * 1.2);
        }
        state.blink = state.phase === "swallow" ? 0.15 : (Math.sin(state.t * 2.6) > 0.97 ? 0.2 : 0);

        if (state.t >= dur) advance();
      }
    };

    var use3d = detectWebGL(canvas) && typeof THREE !== "undefined";
    if (use3d) {
      try { renderer = build3D(canvas, hook, state); }
      catch (e) { renderer = null; use3d = false; }
    }
    if (!renderer) {
      mode = "2d";
      renderer = build2D(canvas, hook, state);
    }

    function emit(type, data) {
      try { listeners(Object.assign({ type: type }, data || {})); } catch (e) {}
    }

    function enterPhase(phaseId) {
      state.phase = phaseId;
      state.t = 0;
      var num = state.numbers[currentIndex];
      state.current = num;
      var ph = PHASES[PHASE_INDEX[phaseId]];
      if (phaseId === "idle") {
        emit("msg", { text: ph.msg, step: currentIndex });
      } else if (phaseId === "look") {
        if (renderer.pickTarget) renderer.pickTarget(num);
        emit("msg", { text: "🎯 " + num + "번 공, 저거다!", step: currentIndex });
      } else if (phaseId === "tongue") {
        emit("msg", { text: "👅 혀 날름! " + num + "번", step: currentIndex });
      } else if (phaseId === "retract") {
        emit("msg", { text: "🌀 " + num + "번을 감아온다", step: currentIndex });
      } else if (phaseId === "swallow") {
        emit("msg", { text: "😋 꿀꺽! " + num + "번 삼킴", step: currentIndex });
        emit("swallow", { number: num, step: currentIndex });
      } else if (phaseId === "strain") {
        emit("msg", { text: "😤 힘주기…", step: currentIndex });
      } else if (phaseId === "poop") {
        if (renderer.ejectBall) renderer.ejectBall(num, ejectIndex);
        ejectIndex++;
        emit("msg", { text: "💩 퐁! " + num + "번 배출!", step: currentIndex });
        emit("poop", { number: num, index: currentIndex });
      }
      hook.phaseEntered = true;
    }

    function advance() {
      var order = ["idle", "look", "tongue", "retract", "swallow", "strain", "poop"];
      var idx = order.indexOf(state.phase);
      if (idx < order.length - 1) {
        enterPhase(order[idx + 1]);
        return;
      }
      currentIndex++;
      if (currentIndex >= state.numbers.length) {
        state.running = false;
        state.done = true;
        state.phase = "idle";
        state.belly = 0;
        emit("done", { numbers: state.numbers.slice() });
        return;
      }
      enterPhase("idle");
    }

    /* 자동 시작(첫 진입) */
    function run(numbers, doneCb) {
      state.numbers = (numbers || []).slice(0, 6);
      state.running = true;
      state.done = false;
      currentIndex = 0;
      ejectIndex = 0;
      state.belly = 0;
      if (renderer.resetEjected) renderer.resetEjected();
      enterPhase("idle");
      if (doneCb) listeners = (function (old) {
        return function (ev) { old(ev); if (ev.type === "done") doneCb(ev); };
      })(listeners);
    }

    return {
      mode: mode,
      renderer: renderer,
      run: run,
      stop: function () { state.running = false; },
      state: state,
      setSpeed: function (v) { state.speed = v || 1; },
      jump: function (step, phaseId) {
        state.running = true;
        currentIndex = step;
        enterPhase(phaseId || "tongue");
      },
      resize: function () { if (renderer.resize) renderer.resize(); },
      dispose: function () { if (renderer.dispose) renderer.dispose(); }
    };
  }

  return { create: create, detectWebGL: detectWebGL, PHASES: PHASES };
})();

if (typeof window !== "undefined") window.LottoToad = ToadStage;
/* @@LOTTO_3D_END@@ */
