"use client";

import { useEffect, useRef } from "react";
import { Activity, Radio, Wrench } from "lucide-react";
import * as THREE from "three";

function CommandScene() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x090d0e, 9, 24);

    const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100);
    camera.position.set(7.5, 5.4, 8.4);
    camera.lookAt(0, 0.6, 0);

    const ambient = new THREE.HemisphereLight(0xd9e6df, 0x101616, 1.45);
    scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
    keyLight.position.set(4, 8, 5);
    scene.add(keyLight);

    const amberLight = new THREE.PointLight(0xffc500, 18, 14, 2);
    amberLight.position.set(-3.2, 2.4, 0.4);
    scene.add(amberLight);

    const road = new THREE.Mesh(
      new THREE.PlaneGeometry(22, 8),
      new THREE.MeshStandardMaterial({ color: 0x141b1b, roughness: 0.87, metalness: 0.1 }),
    );
    road.rotation.x = -Math.PI / 2;
    road.position.y = -0.04;
    scene.add(road);

    const shoulderMaterial = new THREE.MeshStandardMaterial({ color: 0x26312f, roughness: 0.96 });
    for (const z of [-3.45, 3.45]) {
      const shoulder = new THREE.Mesh(new THREE.BoxGeometry(22, 0.08, 0.28), shoulderMaterial);
      shoulder.position.set(0, 0, z);
      scene.add(shoulder);
    }

    const lineMaterial = new THREE.MeshBasicMaterial({ color: 0xffc500, transparent: true, opacity: 0.88 });
    for (let x = -9; x <= 9; x += 2.2) {
      const divider = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.025, 0.07), lineMaterial);
      divider.position.set(x, 0.01, 0);
      scene.add(divider);
    }

    const truck = new THREE.Group();
    const bodyMaterial = new THREE.MeshStandardMaterial({ color: 0xd8dfd9, roughness: 0.45, metalness: 0.43 });
    const cabinMaterial = new THREE.MeshStandardMaterial({ color: 0xffc500, roughness: 0.35, metalness: 0.28 });
    const glassMaterial = new THREE.MeshStandardMaterial({ color: 0x1d4a58, roughness: 0.2, metalness: 0.76 });
    const tireMaterial = new THREE.MeshStandardMaterial({ color: 0x0b0f0f, roughness: 0.82 });

    const cargo = new THREE.Mesh(new THREE.BoxGeometry(3.25, 1.35, 1.55), bodyMaterial);
    cargo.position.set(-0.65, 1.05, 0);
    truck.add(cargo);

    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.2, 1.5), cabinMaterial);
    cabin.position.set(1.6, 0.82, 0);
    truck.add(cabin);

    const windshield = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.54, 1.06), glassMaterial);
    windshield.position.set(2.215, 1.03, 0);
    truck.add(windshield);

    for (const x of [-1.55, 1.38]) {
      for (const z of [-0.82, 0.82]) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.2, 20), tireMaterial);
        wheel.rotation.x = Math.PI / 2;
        wheel.position.set(x, 0.4, z);
        truck.add(wheel);
      }
    }

    truck.position.set(-1.1, 0, 0);
    truck.rotation.y = -0.15;
    scene.add(truck);

    const beacon = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.12, 0.1, 16),
      new THREE.MeshBasicMaterial({ color: 0x22d3ee }),
    );
    beacon.position.set(1.6, 1.48, 0);
    truck.add(beacon);

    const ringGeometry = new THREE.RingGeometry(1.12, 1.18, 64);
    const ring = new THREE.Mesh(
      ringGeometry,
      new THREE.MeshBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.85, side: THREE.DoubleSide }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(-0.8, 0.035, 0);
    scene.add(ring);

    const markerGroup = new THREE.Group();
    const markerMaterial = new THREE.MeshBasicMaterial({ color: 0xffc500 });
    for (const [x, z] of [[-4.4, -1.7], [-4.4, 1.7], [3.85, -1.7], [3.85, 1.7]]) {
      const marker = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.58, 4), markerMaterial);
      marker.position.set(x, 0.29, z);
      marker.rotation.y = Math.PI / 4;
      markerGroup.add(marker);
    }
    scene.add(markerGroup);

    const particlesGeometry = new THREE.BufferGeometry();
    const particleCount = 90;
    const positions = new Float32Array(particleCount * 3);
    for (let index = 0; index < particleCount; index += 1) {
      positions[index * 3] = (Math.random() - 0.5) * 18;
      positions[index * 3 + 1] = 0.25 + Math.random() * 4.5;
      positions[index * 3 + 2] = (Math.random() - 0.5) * 7;
    }
    particlesGeometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const particles = new THREE.Points(
      particlesGeometry,
      new THREE.PointsMaterial({ color: 0x8ba59a, size: 0.025, transparent: true, opacity: 0.7 }),
    );
    scene.add(particles);

    const resize = () => {
      const { width, height } = canvas.getBoundingClientRect();
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();

    let frameId = 0;
    const clock = new THREE.Clock();
    const render = () => {
      const elapsed = clock.getElapsedTime();
      if (!prefersReducedMotion) {
        truck.position.x = -1.1 + Math.sin(elapsed * 0.52) * 0.22;
        truck.rotation.y = -0.15 + Math.sin(elapsed * 0.52) * 0.028;
        ring.scale.setScalar(1 + Math.sin(elapsed * 1.8) * 0.055);
        ring.material.opacity = 0.62 + (Math.sin(elapsed * 1.8) + 1) * 0.12;
        beacon.material.color.setHex(Math.sin(elapsed * 2.5) > 0 ? 0x22d3ee : 0x8be6ef);
        markerGroup.rotation.y = elapsed * 0.08;
        particles.rotation.y = elapsed * 0.018;
      }
      renderer.render(scene, camera);
      frameId = requestAnimationFrame(render);
    };
    render();

    return () => {
      cancelAnimationFrame(frameId);
      observer.disconnect();
      road.geometry.dispose();
      road.material.dispose();
      particlesGeometry.dispose();
      (particles.material as THREE.Material).dispose();
      renderer.dispose();
    };
  }, []);

  return <canvas ref={canvasRef} className="maintenance-canvas" aria-hidden="true" />;
}

export default function MaintenanceGate() {
  return (
    <main className="maintenance-shell">
      <CommandScene />
      <div className="maintenance-noise" aria-hidden="true" />

      <header className="maintenance-header">
        <div className="maintenance-mark" aria-label="VANGUARD Fleet Control Tower">
          <span className="maintenance-mark-icon"><Radio size={18} strokeWidth={2.4} /></span>
          <span>
            <strong>VANGUARD</strong>
            <small>Fleet Control Tower</small>
          </span>
        </div>
        <div className="maintenance-live"><span /> Sistem operasional</div>
      </header>

      <section className="maintenance-copy" aria-labelledby="maintenance-title">
        <div className="maintenance-status"><Wrench size={15} /> Peningkatan terjadwal</div>
        <h1 id="maintenance-title">Pusat kendali<br />sedang disiapkan.</h1>
        <p>
          Kami sedang menyelesaikan peningkatan pada ruang kendali VANGUARD.
          Akses akan dibuka kembali setelah pemeriksaan operasional selesai.
        </p>
        <div className="maintenance-rule" aria-hidden="true"><span /></div>
        <dl className="maintenance-meta">
          <div><dt>MODE</dt><dd>Pemeliharaan</dd></div>
          <div><dt>LAYANAN</dt><dd>Dalam pemeriksaan</dd></div>
        </dl>
      </section>

      <aside className="maintenance-readout" aria-label="Status pemeliharaan">
        <div><Activity size={16} /><span>COMMAND SYSTEM</span></div>
        <strong>CALIBRATING</strong>
        <p>Telemetri dan workspace sedang melalui pemeriksaan akhir.</p>
      </aside>

      <footer className="maintenance-footer">
        <span>VANGUARD / CONTROL TOWER</span>
        <span>MAINTENANCE MODE</span>
      </footer>
    </main>
  );
}
