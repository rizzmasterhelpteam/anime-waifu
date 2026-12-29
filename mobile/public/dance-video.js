// A mobile dance holds one H.264 access unit per cel. Decode only as far as
// the requested atlas page, keeping the shared player's two-page window.
(function (root) {
  let sharedMotionRenderer = null;
  function getMotionRenderer(meta) {
    const { width, height, columns, framesPerPage } = meta;
    const rows = Math.ceil(framesPerPage / columns);
    const pw = width * columns, ph = height * rows;
    if (sharedMotionRenderer && !sharedMotionRenderer.isLost()) {
      sharedMotionRenderer.configure(meta, pw, ph);
      return sharedMotionRenderer;
    }
    sharedMotionRenderer = createRenderer(meta);
    return sharedMotionRenderer;
  }

  function createRenderer(meta) {
    let { width, height, columns, framesPerPage } = meta;
    let rows = Math.ceil(framesPerPage / columns);
    const canvas = new OffscreenCanvas(width * columns, height * rows);
    const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, depth: false });
    if (!gl) throw Error("Dance graphics unavailable");
    const program = gl.createProgram();
    function attach(type, source) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    attach(gl.VERTEX_SHADER, `#version 300 es
      out vec2 uv;
      void main() {
        vec2 point = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
        gl_Position = vec4(point * 2.0 - 1.0, 0., 1.);
        uv = vec2(point.x * 0.5, 1.0 - point.y);
      }`);
    attach(gl.FRAGMENT_SHADER, `#version 300 es
      precision highp float;
      uniform sampler2D frame;
      in vec2 uv;
      out vec4 pixel;
      void main() {
        vec3 rgb = texture(frame, uv).rgb;
        float alpha = texture(frame, uv + vec2(0.5, 0.)).r;
        pixel = vec4(rgb * alpha, alpha);
      }`);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error("Dance shader unavailable");
    gl.useProgram(program);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return {
      isLost() {
        return gl.isContextLost();
      },
      configure(nextMeta, pw, ph) {
        ({ width, height, columns, framesPerPage } = nextMeta);
        rows = Math.ceil(framesPerPage / columns);
        if (canvas.width !== pw) canvas.width = pw;
        if (canvas.height !== ph) canvas.height = ph;
      },
      draw(frame, slot) {
        const row = Math.floor(slot / columns);
        gl.viewport((slot % columns) * width, (rows - 1 - row) * height, width, height);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        if (gl.isContextLost()) throw Error("Dance graphics interrupted");
      },
      finish() {
        return canvas.transferToImageBitmap();
      },
      close() {
        gl.getExtension("WEBGL_lose_context")?.loseContext();
      },
    };
  }

  class MobileDanceVideo {
    static async decodeMotion({ width, height }, { columns, count }, bytes) {
      // Short gestures fit on one atlas page for reverse playback and lip sync.
      // Reuse one cached WebGL2 shader context and avoid willReadFrequently CPU
      // readbacks (which stalled the POCO main thread by ~72ms per clip).
      const video = new MobileDanceVideo({
        width, height, columns, fps: 24, frameCount: count, framesPerPage: count,
      }, bytes, true);
      try {
        const page = await video.page(0);
        try {
          const surface = new OffscreenCanvas(page.width, page.height);
          surface.getContext("2d").drawImage(page, 0, 0);
          return surface.transferToImageBitmap();
        } finally {
          page.close();
        }
      } finally {
        video.close();
      }
    }

    constructor(meta, bytes, reuseRenderer = false) {
      this.meta = meta;
      this.requests = new Map();
      this.ready = new Map();
      this.next = 0;
      this.decoded = 0;
      this.units = [];
      const view = new DataView(bytes);
      let offset = 0;
      for (let i = 0; i < meta.frameCount; i++) {
        const size = view.getUint32(offset, true);
        offset += 4;
        if (!size || offset + size > bytes.byteLength) throw Error("Invalid dance frame");
        this.units.push(new Uint8Array(bytes, offset, size));
        offset += size;
      }
      if (offset !== bytes.byteLength) throw Error("Unexpected dance data");

      this.reuseRenderer = reuseRenderer;
      this.renderer = reuseRenderer ? getMotionRenderer(meta) : createRenderer(meta);
      try {
        this.decoder = new VideoDecoder({
          output: frame => this.receive(frame),
          error: error => this.close(error),
        });
        this.decoder.configure({
          codec: "avc1.640028",
          codedWidth: meta.width * 2,
          codedHeight: meta.height,
          optimizeForLatency: true,
          // Some Android hardware decoders hold the last few frames of a batch.
          // Software decoding has lower startup latency for these small clips.
          hardwareAcceleration: "prefer-software",
        });
      } catch (error) {
        this.close(error);
        throw error;
      }
    }

    page(index) {
      if (this.error) return Promise.reject(this.error);
      if (this.ready.has(index)) {
        const bitmap = this.ready.get(index);
        this.ready.delete(index);
        return Promise.resolve(bitmap);
      }
      if ((index + 1) * this.meta.framesPerPage <= this.decoded) {
        return Promise.reject(Error("Dance page already passed"));
      }
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => this.close(Error("Dance decoding timed out")), 4000);
        this.requests.set(index, { resolve, reject, timeout });
        this.pump();
      });
    }

    pump() {
      if (!this.requests.size) return;
      // Allow for devices that ignore the software preference and buffer output.
      const end = (Math.max(...this.requests.keys()) + 1) * this.meta.framesPerPage;
      const limit = Math.min(this.units.length, end + 4);
      try {
        while (this.next < limit && this.next - this.decoded < 8) {
          const index = this.next++;
          this.decoder.decode(new EncodedVideoChunk({
            type: index === 0 ? "key" : "delta",
            timestamp: Math.round(index * 1e6 / this.meta.fps),
            data: this.units[index],
          }));
        }
        if (this.next === this.units.length && !this.flushing) {
          this.flushing = true;
          this.decoder.flush().catch(error => this.close(error));
        }
      } catch (error) {
        this.close(error);
      }
    }

    receive(frame) {
      try {
        if (this.error) return;
        const { fps, framesPerPage, frameCount } = this.meta;
        const index = Math.round(frame.timestamp * fps / 1e6);
        if (index !== this.decoded++) throw Error("Unexpected dance frame order");
        const page = Math.floor(index / framesPerPage);
        const slot = index % framesPerPage;
        this.renderer.draw(frame, slot);
        if (slot === framesPerPage - 1 || index === frameCount - 1) {
          const bitmap = this.renderer.finish();
          const request = this.requests.get(page);
          if (request) {
            clearTimeout(request.timeout);
            this.requests.delete(page);
            request.resolve(bitmap);
          } else {
            for (const previous of this.ready.values()) previous.close();
            this.ready.clear();
            this.ready.set(page, bitmap);
          }
        }
        this.pump();
      } catch (error) {
        this.close(error);
      } finally {
        frame.close();
      }
    }

    close(error = Error("Dance cancelled")) {
      if (this.error) return;
      this.error = error;
      if (this.decoder && this.decoder.state !== "closed") this.decoder.close();
      if (!this.reuseRenderer) this.renderer.close();
      for (const bitmap of this.ready.values()) bitmap.close();
      this.ready.clear();
      for (const request of this.requests.values()) {
        clearTimeout(request.timeout);
        request.reject(error);
      }
      this.requests.clear();
      this.units = [];
    }
  }

  root.MobileDanceVideo = MobileDanceVideo;
})(globalThis);
