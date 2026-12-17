AFRAME.registerGeometry('terreno-circular', {
  schema: {
    radius: { default: 40, min: 1 },
    segments: { type: 'int', default: 192, min: 8 }
  },
  init: function ({ radius, segments }) {
    const diametro = radius * 2;
    const geometria = new AFRAME.THREE.PlaneGeometry(diametro, diametro, segments, segments);
    const posiciones = geometria.getAttribute('position');
    const uv = geometria.getAttribute('uv');

    // Proyecta la cuadrícula sobre un disco con subdivisiones para el relieve.
    for (let i = 0; i < posiciones.count; i++) {
      const u = posiciones.getX(i) / radius;
      const v = posiciones.getY(i) / radius;
      const x = u * Math.sqrt(1 - v * v / 2);
      const y = v * Math.sqrt(1 - u * u / 2);
      posiciones.setXYZ(i, x * radius, y * radius, 0);
      uv.setXY(i, (x + 1) / 2, (y + 1) / 2);
    }

    this.geometry = geometria;
  }
});

// 1. Contorno al señalar un objeto
AFRAME.registerComponent('resaltado-hover', {
  init: function () {
    const el = this.el;
    const THREE = AFRAME.THREE;
    this.contornos = [];
    this.material = new THREE.MeshBasicMaterial({
      color: '#ffc83d',
      side: THREE.BackSide,
      toneMapped: false
    });
    this.material.onBeforeCompile = function (shader) {
      // Desplaza las caras posteriores en pantalla para dibujar la silueta.
      shader.vertexShader = shader.vertexShader.replace(
        '#include <project_vertex>',
        `#include <project_vertex>
         vec2 direccion = (normalMatrix * normal).xy;
         direccion /= max(length(direccion), 0.001);
         float aspecto = projectionMatrix[0][0] / projectionMatrix[1][1];
         gl_Position.xy += direccion * vec2(aspecto, 1.0) * 0.014 * gl_Position.w;`
      );
    };

    this.mostrar = () => {
      this.prepararContorno();
      this.contornos.forEach(contorno => { contorno.visible = true; });
    };
    this.ocultar = () => {
      this.contornos.forEach(contorno => { contorno.visible = false; });
    };
    el.addEventListener('mouseenter', this.mostrar);
    el.addEventListener('mouseleave', this.ocultar);
  },
  prepararContorno: function () {
    const modelo = this.el.getObject3D('mesh');
    if (!modelo || modelo === this.modelo) return;

    this.contornos.forEach(contorno => contorno.removeFromParent());
    this.contornos = [];
    this.modelo = modelo;

    const mallas = [];
    modelo.traverse(objeto => {
      if (objeto.isMesh && objeto.geometry.hasAttribute('normal')) mallas.push(objeto);
    });
    mallas.forEach(malla => {
      const contorno = new AFRAME.THREE.Mesh(malla.geometry, this.material);
      contorno.raycast = function () {};
      malla.add(contorno);
      this.contornos.push(contorno);
    });
  },
  remove: function () {
    this.el.removeEventListener('mouseenter', this.mostrar);
    this.el.removeEventListener('mouseleave', this.ocultar);
    this.contornos.forEach(contorno => contorno.removeFromParent());
    this.material.dispose();
  }
});

AFRAME.registerComponent('cursor-neutro', {
  events: {
    mouseenter: function () {
      this.el.sceneEl.canvas?.classList.add('cursor-neutro');
    },
    mouseleave: function () {
      this.restaurarCursor();
    }
  },
  pause: function () {
    this.restaurarCursor();
  },
  restaurarCursor: function () {
    this.el.sceneEl.canvas?.classList.remove('cursor-neutro');
  }
});

// 2. Fichas por proximidad o mediante clic
AFRAME.registerComponent('ficha-interactiva', {
  schema: {
    panel: { type: 'selector' },
    distanciaMaxima: { default: 4 },
    automatica: { default: false }
  },
  init: function () {
    const panel = this.data.panel;
    if (!panel) return;

    this.panel = panel;
    this.referencia = this.data.automatica ? this.el : panel;
    this.descripcion = panel.querySelector('[data-descripcion]');
    this.enFoco = false;
    this.abierta = false;
    this.posicionCamara = new AFRAME.THREE.Vector3();
    this.posicionReferencia = new AFRAME.THREE.Vector3();

    if (this.data.automatica) return;

    this.alEntrar = () => {
      this.enFoco = true;
      this.actualizarVisibilidad();
    };
    this.alSalir = () => {
      this.enFoco = false;
      this.actualizarVisibilidad();
    };
    this.alHacerClic = () => {
      this.abierta = this.estaCerca() && !this.abierta;
      this.actualizarVisibilidad();
    };

    this.el.addEventListener('mouseenter', this.alEntrar);
    this.el.addEventListener('mouseleave', this.alSalir);
    this.el.addEventListener('click', this.alHacerClic);
  },
  estaCerca: function () {
    const camara = this.el.sceneEl.camera;
    if (!camara) return false;

    camara.getWorldPosition(this.posicionCamara);
    this.referencia.object3D.getWorldPosition(this.posicionReferencia);
    return this.posicionCamara.distanceToSquared(this.posicionReferencia) <= this.data.distanciaMaxima ** 2;
  },
  actualizarVisibilidad: function () {
    const visible = (this.data.automatica || this.enFoco || this.abierta) && this.estaCerca();
    if (!visible) this.abierta = false;
    if (this.panel.getAttribute('visible') !== visible) {
      this.panel.setAttribute('visible', visible);
    }
    const descripcionVisible = visible && (this.data.automatica || this.abierta);
    if (this.descripcion && this.descripcion.getAttribute('visible') !== descripcionVisible) {
      this.descripcion.setAttribute('visible', descripcionVisible);
    }
  },
  tick: function () {
    if (this.panel && (this.data.automatica || this.enFoco || this.abierta)) this.actualizarVisibilidad();
  },
  remove: function () {
    if (!this.panel) return;
    if (!this.data.automatica) {
      this.el.removeEventListener('mouseenter', this.alEntrar);
      this.el.removeEventListener('mouseleave', this.alSalir);
      this.el.removeEventListener('click', this.alHacerClic);
    }
    this.panel.setAttribute('visible', false);
    if (this.descripcion) this.descripcion.setAttribute('visible', false);
  }
});

// 3. Colisiones del recorrido a pie
AFRAME.registerComponent('recorrido-colisiones', {
  dependencies: ['wasd-controls'],
  schema: {
    templo: { type: 'selector' },
    suelo: { type: 'selector' },
    radio: { default: 0.2 },
    escalonMaximo: { default: 0.32 }
  },
  init: function () {
    const THREE = AFRAME.THREE;
    this.pies = new THREE.Vector3();
    this.rayoSuelo = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
    this.rayoMuro = new THREE.Raycaster();
    this.limitesBase = new THREE.Box3();
    this.impactos = [];
    this.muros = [];
  },
  cargarColision: function () {
    const modelo = this.data.templo?.getObject3D('mesh');
    if (modelo === this.modelo) return;

    this.modelo = modelo;
    this.base = null;
    this.muros = [];
    if (!modelo) return;
    modelo.updateWorldMatrix(true, true);

    // El GLB separa los peldaños y el podio en la malla de material Base.
    const materialesSolidos = ['Stone_Walls', 'Plinths', 'Doorway', 'Doorway_Surround'];
    modelo.traverse(objeto => {
      if (!objeto.isMesh) return;
      const material = objeto.material.name;
      if (material === 'Base') this.base = objeto;
      if (materialesSolidos.includes(material)) this.muros.push(objeto);
    });
    if (this.base) this.limitesBase.setFromObject(this.base);
  },
  alturaEn: function (x, z) {
    const limites = this.limitesBase;
    if (!this.base || x < limites.min.x || x > limites.max.x || z < limites.min.z || z > limites.max.z) {
      return 0;
    }

    const rayo = this.rayoSuelo;
    rayo.ray.origin.set(x, limites.max.y + 0.05, z);
    this.impactos.length = 0;
    rayo.intersectObject(this.base, false, this.impactos);
    return this.impactos.length ? Math.max(0, this.impactos[0].point.y) : 0;
  },
  intentarPaso: function (dx, dz) {
    const distancia = Math.hypot(dx, dz);
    if (!distancia) return true;

    const { radio, suelo, escalonMaximo } = this.data;
    const x = this.pies.x + dx;
    const z = this.pies.z + dz;
    const radioSuelo = suelo?.components.geometry?.data.radius;
    if (radioSuelo && Math.hypot(x, z) > radioSuelo - radio) return false;

    const dirX = dx / distancia;
    const dirZ = dz / distancia;
    const altura = this.alturaEn(x, z);
    // Los desniveles mayores que un peldaño bloquean el paso en ambos sentidos.
    if (this.pies.y - altura > escalonMaximo) return false;

    const alturaDelante = this.alturaEn(x + dirX * radio, z + dirZ * radio);
    if (Math.max(altura, alturaDelante) - this.pies.y > escalonMaximo) return false;

    const rayo = this.rayoMuro;
    rayo.ray.direction.set(dirX, 0, dirZ);
    rayo.far = distancia + radio;
    const alturaCuerpo = Math.max(this.pies.y, altura) + 0.12;
    for (const lateral of [-radio, 0, radio]) {
      rayo.ray.origin.set(this.pies.x - dirZ * lateral, alturaCuerpo, this.pies.z + dirX * lateral);
      this.impactos.length = 0;
      rayo.intersectObjects(this.muros, false, this.impactos);
      if (this.impactos.length) return false;
    }

    this.pies.set(x, altura, z);
    return true;
  },
  tick: function (tiempo, delta) {
    // A-Frame también activa vr-mode al abrir el visor 2D a pantalla completa.
    if (this.el.sceneEl.renderer?.xr?.isPresenting) {
      this.iniciado = false;
      return;
    }

    const camara = this.el.object3D.position;
    const rig = this.el.object3D.parent.position;
    this.cargarColision();
    if (!this.iniciado) {
      this.pies.set(rig.x + camara.x, rig.y, rig.z + camara.z);
      this.iniciado = true;
    }

    // Se comprueba el trayecto en tramos cortos incluso si baja la tasa de fotogramas.
    this.pies.y = this.alturaEn(this.pies.x, this.pies.z);
    const dx = rig.x + camara.x - this.pies.x;
    const dz = rig.z + camara.z - this.pies.z;
    const tramos = Math.ceil(Math.hypot(dx, dz) / 0.1);
    for (let i = 0; i < tramos; i++) {
      if (!this.intentarPaso(dx / tramos, dz / tramos)) {
        this.intentarPaso(dx / tramos, 0);
        this.intentarPaso(0, dz / tramos);
      }
    }

    camara.x = this.pies.x - rig.x;
    camara.z = this.pies.z - rig.z;
    const diferenciaAltura = this.pies.y - rig.y;
    const rapidezVertical = diferenciaAltura < 0 ? 32 : 16;
    rig.y += diferenciaAltura * (1 - Math.exp(-rapidezVertical * delta / 1000));
  },
  reiniciar: function () {
    this.iniciado = false;
    this.el.object3D.position.x = 0;
    this.el.object3D.position.z = 0;
    this.el.components['wasd-controls'].velocity.set(0, 0, 0);
  }
});

// 4. Desplazamiento rápido (Hotspots) moviendo el #rig de la cámara
AFRAME.registerComponent('ir-a-punto', {
  schema: {
    destino: { type: 'vec3', default: { x: 0, y: 0, z: 10 } }
  },
  init: function () {
    const destino = this.data.destino;

    this.el.addEventListener('click', function () {
      const rig = document.querySelector('#rig');
      if (rig) {
        rig.setAttribute('position', destino);
        rig.querySelector('[recorrido-colisiones]')?.components['recorrido-colisiones']?.reiniciar();
      }
    });
  }
});

// 5. Ambiente sonoro en pantalla completa o con la ventana maximizada
AFRAME.registerComponent('sonido-pantalla-completa', {
  schema: {
    audio: { type: 'selector' },
    volumen: { default: 0.7, min: 0, max: 1 }
  },
  init: function () {
    this.audio = this.data.audio;
    if (!this.audio) return;

    this.documento = this.el.ownerDocument;
    this.ventana = this.documento.defaultView;
    try {
      // Si la escena está en el iframe del índice, medir la ventana que lo contiene.
      if (this.ventana.top.document) this.ventana = this.ventana.top;
    } catch {
      // El documento superior puede pertenecer a otro origen.
    }

    // Los clics y las teclas también reintentan el audio si el navegador lo bloqueó.
    this.eventosDocumento = ['fullscreenchange', 'webkitfullscreenchange', 'visibilitychange', 'click', 'keydown'];
    this.audio.volume = this.data.volumen;
    this.sincronizarAudio = this.sincronizarAudio.bind(this);
    this.prepararAudio = this.prepararAudio.bind(this);
  },
  play: function () {
    if (!this.audio) return;
    this.el.addEventListener('click', this.prepararAudio, true);
    this.eventosDocumento.forEach(evento => this.documento.addEventListener(evento, this.sincronizarAudio));
    this.ventana.addEventListener('resize', this.sincronizarAudio);
    this.sincronizarAudio();
  },
  pause: function () {
    if (!this.audio) return;
    this.el.removeEventListener('click', this.prepararAudio, true);
    this.eventosDocumento.forEach(evento => this.documento.removeEventListener(evento, this.sincronizarAudio));
    this.ventana.removeEventListener('resize', this.sincronizarAudio);
    this.cancelarEspera();
    this.audio.pause();
  },
  visorCompleto: function () {
    const elemento = this.documento.fullscreenElement || this.documento.webkitFullscreenElement;
    return Boolean(elemento && (elemento.contains(this.el) || this.el.contains(elemento)));
  },
  prepararAudio: function (evento) {
    if (!evento.target.closest?.('.a-enter-vr-button') || this.visorCompleto()) return;

    // Captura el gesto antes de que el botón de A-Frame solicite la pantalla completa.
    this.cancelarEspera();
    this.audio.muted = !this.ventanaMaximizada();
    this.esperaPantallaCompleta = setTimeout(() => {
      this.esperaPantallaCompleta = null;
      this.sincronizarAudio();
    }, 1500);
    this.reproducirAudio();
  },
  cancelarEspera: function () {
    clearTimeout(this.esperaPantallaCompleta);
    this.esperaPantallaCompleta = null;
  },
  ventanaMaximizada: function () {
    const { outerWidth, outerHeight, screen } = this.ventana;
    // El sistema puede incluir los bordes invisibles de la ventana en las medidas.
    const margen = 16;
    return (Math.abs(outerWidth - screen.availWidth) <= margen &&
            Math.abs(outerHeight - screen.availHeight) <= margen) ||
           (Math.abs(outerWidth - screen.width) <= margen &&
            Math.abs(outerHeight - screen.height) <= margen);
  },
  sincronizarAudio: function () {
    const audioPermitido = !this.documento.hidden && (this.visorCompleto() || this.ventanaMaximizada());
    if (audioPermitido) {
      this.cancelarEspera();
      this.audio.muted = false;
      this.reproducirAudio();
    } else if (this.documento.hidden || !this.esperaPantallaCompleta) {
      this.audio.pause();
    }
  },
  reproducirAudio: function () {
    if (!this.audio.paused || this.audio.error) {
      return;
    }
    this.audio.play().catch(error => {
      if (error.name !== 'NotAllowedError' && error.name !== 'AbortError') {
        console.warn('No se pudo reproducir el sonido ambiental.', error);
      }
    });
  }
});
