// Select the viewer token, target the target token, with a wall between them. Paste into the F12 console.
(async () => {
  const base = "/modules/tokenvisibility/scripts/geometry";
  const { ObstacleOcclusionTest } = await import(`${base}/ObstacleOcclusionTest.js`);
  const { Frustum } = await import(`${base}/3d/Frustum.js`);
  const { Point3d } = await import(`${base}/3d/Point3d.js`);

  const viewer = canvas.tokens.controlled[0];
  const target = game.user.targets.first();
  if ( !viewer || !target ) return console.error("Control a viewer token and target another token.");

  const step = (name, fn) => {
    try { return fn(); }
    catch(err) { console.error(`FAILED at: ${name}`, err); throw err; }
  };

  // 1. Were the wall geometries created?
  const mgr = CONFIG.GeometryLib.geometryManager;
  console.log("1. Walls in scene / wall geometries:", canvas.scene.walls.size, "/", mgr.walls.geometryMap.size);

  // 2. Are the token bounding boxes sane?
  const vGeom = step("viewer geometry", () => mgr.tokens.geomForPlaceable(viewer).full);
  const tGeom = step("target geometry", () => mgr.tokens.geomForPlaceable(target).full);
  const V = vGeom.aabb.getCenter(new Point3d());
  const T = tGeom.aabb.getCenter(new Point3d());
  const dir = T.subtract(V, new Point3d());
  console.log("2. Viewer center", `${V}`, "target center", `${T}`,
    "target AABB", `${tGeom.aabb.min}`, `${tGeom.aabb.max}`);

  // 3. Test each wall directly, then each filter the occlusion test applies.
  const frustum = step("frustum", () => Frustum.fromAABB(tGeom.aabb, { viewpoint: V }));
  const rows = [];
  for ( const [uuid, g] of mgr.walls.geometryMap ) {
    if ( !step(`ray test ${uuid}`, () => g.intersectsRay(V, dir)) ) continue;
    rows.push({
      uuid,
      couldBlock: g.couldBlock({ senseType: "sight", levelId: viewer.document.level }),
      inQuadtree: mgr.walls.quadtree.getObjects(g.aabb).has(g),
      inFrustum: step(`frustum overlap ${uuid}`, () => frustum.overlapsGeometry(g))
    });
  }
  console.log("3. Walls crossing the viewer-target ray:", rows.length);
  console.table(rows);

  // 4. Full occlusion test.
  const ot = new ObstacleOcclusionTest();
  ot.initialize({ subjectTokenD: viewer.document, tokensToExclude: [viewer, target], levelId: viewer.document.level });
  step("ObstacleOcclusionTest update", () => { ot.frustum = frustum; });
  console.log("4. Obstacle counts:",
    Object.fromEntries(Object.entries(ot.obstacleGeometries).map(([k, s]) => [k, s.size])));
  console.log("   Occluded:", step("segmentIsOccluded", () => ot.segmentIsOccluded(V, T)));
})();
