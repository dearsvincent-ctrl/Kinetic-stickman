import * as THREE from "three";
import { Stickman } from "../character/Stickman.js";
import { sampleGhost } from "./TrialRecords.js";
/** Built once per course, shared primitive batches; no per-frame course queries. */
export class TrialView {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.visible = false;
    scene.add(this.group);
    this.resources = [];
    this.ghost = new Stickman();
    const mat = new THREE.MeshBasicMaterial({
      color: 0x86f2da,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    });
    this.resources.push(mat);
    this.ghost.root.traverse((n) => {
      if (n.isMesh) {
        n.material = mat;
        n.castShadow = n.receiveShadow = false;
      }
    });
    this.group.add(this.ghost.root);
    this.ghost.root.visible = false;
    this.pose = {
      position: this.ghost.root.position,
      quaternion: this.ghost.root.quaternion,
      end: new THREE.Quaternion(),
    };
    this.courseGroup = null;
    this.labels = [];
  }
  setCourse(course) {
    if (this.courseGroup) {
      this.group.remove(this.courseGroup);
      for (const r of this.courseResources) r.dispose();
    }
    this.courseResources = [];
    this.courseGroup = new THREE.Group();
    this.group.add(this.courseGroup);
    this.labels = [];
    const own = (r) => (this.courseResources.push(r), r),
      geo = own(new THREE.BoxGeometry(1, 1, 1)),
      cyl = own(new THREE.CylinderGeometry(1, 1, 1, 8)),
      material = own(
        new THREE.MeshStandardMaterial({ color: 0xd6a477, roughness: 1 }),
      ),
      roof = own(
        new THREE.MeshStandardMaterial({ color: 0x677f78, roughness: 1 }),
      ),
      paint = own(new THREE.MeshBasicMaterial({ color: 0x96d9c6 }));
    const transforms = [];
    for (const s of course.structures) {
      const g = s.kind === "pole" ? cyl : geo,
        m = s.kind === "pole" ? material : roof,
        mesh = new THREE.Mesh(g, m);
      mesh.position.set(
        s.kind === "pole" ? s.x : (s.minX + s.maxX) / 2,
        (s.bottom + s.top) / 2,
        s.kind === "pole" ? s.z : (s.minZ + s.maxZ) / 2,
      );
      mesh.scale.set(
        s.kind === "pole" ? s.radius : s.maxX - s.minX,
        s.top - s.bottom,
        s.kind === "pole" ? s.radius : s.maxZ - s.minZ,
      );
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      transforms.push({ g, m, p: mesh.position, s: mesh.scale });
    }
    for (const g of [geo, cyl]) {
      const list = transforms.filter((t) => t.g === g);
      if (!list.length) continue;
      const mesh = new THREE.InstancedMesh(
          g,
          g === cyl ? material : roof,
          list.length,
        ),
        matrix = new THREE.Matrix4(),
        q = new THREE.Quaternion();
      list.forEach((t, i) => {
        matrix.compose(t.p, q, t.s);
        mesh.setMatrixAt(i, matrix);
      });
      mesh.receiveShadow = true;
      this.courseGroup.add(mesh);
    }
    const marks = [];
    const label = (g, text) => {
      const canvas = document.createElement("canvas");
      canvas.width = 256;
      canvas.height = 96;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#12211e";
      ctx.fillRect(0, 0, 256, 96);
      ctx.fillStyle = "#ecdfc5";
      ctx.font = "bold 30px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(text, 128, 40);
      ctx.font = "20px sans-serif";
      ctx.fillText(
        g.type === "stop"
          ? "STOP & HOLD"
          : g.type === "jump"
            ? "JUMP"
            : g.type === "roof"
              ? "ROOFTOP"
              : g.side < 0
                ? "PASS LEFT ←"
                : g.side > 0
                  ? "PASS RIGHT →"
                  : "FOLLOW GATES",
        128,
        74,
      );
      const tex = own(new THREE.CanvasTexture(canvas)),
        mat = own(new THREE.SpriteMaterial({ map: tex, depthWrite: false })),
        sprite = new THREE.Sprite(mat);
      sprite.position.set(g.x, Math.max(3.4, g.minY + 2), g.z);
      sprite.scale.set(3.3, 1.24, 1);
      this.courseGroup.add(sprite);
      this.labels.push(sprite);
    };
    for (const [g, text] of [
      [course.start, "START"],
      ...course.gates.map((g) => [g, String(g.number).padStart(2, "0")]),
      [course.finish, "FINISH"],
    ]) {
      marks.push({
        p: [g.x, Math.max(0.02, g.minY + 0.01), g.z],
        s: [g.width, 0.025, 0.18],
        yaw: Math.atan2(g.nx, g.nz),
      });
      for (const sign of [-1, 1])
        marks.push({
          p: [
            g.x + (sign * g.nz * g.width) / 2,
            1 + g.minY,
            g.z - (sign * g.nx * g.width) / 2,
          ],
          s: [0.07, 2, 0.07],
          yaw: 0,
        });
      label(g, text);
      if (g.type === "stop") {
        const ring = new THREE.Mesh(
          own(new THREE.RingGeometry(g.radius - 0.08, g.radius, 32)),
          paint,
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(g.x, 0.025, g.z);
        this.courseGroup.add(ring);
      }
    }
    const batch = new THREE.InstancedMesh(geo, paint, marks.length),
      matrix = new THREE.Matrix4(),
      q = new THREE.Quaternion(),
      v = new THREE.Vector3(),
      scale = new THREE.Vector3();
    marks.forEach((t, i) => {
      q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, t.yaw);
      matrix.compose(v.fromArray(t.p), q, scale.fromArray(t.s));
      batch.setMatrixAt(i, matrix);
    });
    this.courseGroup.add(batch);
    this.course = course;
  }
  update(run, visible, ghost) {
    this.group.visible = visible;
    if (!visible) return;
    const replay = run.records?.best(run.key)?.replay;
    this.ghost.root.visible = !!(
      ghost &&
      run.state === "running" &&
      sampleGhost(replay, run.elapsed, this.pose)
    );
    if (this.ghost.root.visible) {
      const phase = run.elapsed * 9;
      for (const side of ["left", "right"]) {
        const sign = side === "left" ? 1 : -1;
        this.ghost.joints[side + "Hip"].rotation.x =
          Math.sin(phase) * sign * 0.5;
        this.ghost.joints[side + "Shoulder"].rotation.x =
          -Math.sin(phase) * sign * 0.45;
      }
    }
    for (let i = 0; i < this.labels.length; i++)
      this.labels[i].material.opacity =
        i ===
        (["ready", "countdown", "armed"].includes(run.state)
          ? 0
          : run.index + 1)
          ? 1
          : 0.62;
  }
}
