// Only for the static, flat scene exported in Coastal.glb. Preserve the checkpoint empties.
export function batchScenery(THREE, root) {
  const groups = new Map();
  for (const mesh of root.children) {
    if (!mesh.isMesh || mesh.isSkinnedMesh || mesh.isInstancedMesh || mesh.children.length ||
        !mesh.visible || Array.isArray(mesh.material) || mesh.material.transparent) continue;
    const key = [mesh.geometry.uuid,mesh.material.uuid,mesh.castShadow,mesh.receiveShadow,mesh.layers.mask].join('/');
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(mesh);
  }
  let batches = 0, instances = 0;
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const source = group[0];
    const batch = new THREE.InstancedMesh(source.geometry, source.material, group.length);
    batch.name = 'Batch_' + source.name;
    batch.castShadow = source.castShadow;
    batch.receiveShadow = source.receiveShadow;
    batch.layers.mask = source.layers.mask;
    batch.userData.instanceNames = group.map(item => item.name);
    group.forEach((item, index) => {
      if (item.matrixAutoUpdate) item.updateMatrix();
      batch.setMatrixAt(index, item.matrix);
      root.remove(item);
    });
    batch.instanceMatrix.needsUpdate = true;
    batch.computeBoundingSphere();
    root.add(batch);
    batches++;
    instances += group.length;
  }
  return {batches, instances};
}
