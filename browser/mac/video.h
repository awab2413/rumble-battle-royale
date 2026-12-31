// Apple silicon only. Blit from the core's high-resolution XFB to a
// VideoToolbox surface. No synchronous glReadPixels, JPEG or second GPU
// rescale in the window. WebCodecs receives a low-delay Annex B stream.
#pragma once
#include <OpenGL/OpenGL.h>
#include <OpenGL/CGLIOSurface.h>
#include <OpenGL/gl3.h>
#include <CoreVideo/CoreVideo.h>
#include <VideoToolbox/VideoToolbox.h>
#include <atomic>
#include <cstdint>
#include <iterator>
#include <vector>

class Screen {
  using Bytes = std::vector<uint8_t>;
  static constexpr int width = 1920, height = 1080;
  static constexpr const char *vertex = R"(
    #version 410 core
    out vec2 uv;
    void main() {
      vec2 q = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
      uv = vec2(q.x, 1.0 - q.y);
      gl_Position = vec4(q * 2.0 - 1.0, 0.0, 1.0);
    }
  )";
  // Isolate bright particles at 1/6 resolution. Soft light spills
  // onto their surroundings without blurring the printed game interface.
  static constexpr int lightW = width / 6, lightH = height / 6;
  static constexpr const char *glowSource = R"(
    #version 410 core
    uniform sampler2D source;
    uniform int pass;
    in vec2 uv;
    out vec4 color;
    void main() {
      vec3 result = vec3(0.);
      vec2 scale = 1. / vec2(textureSize(source, 0));
      if (pass == 0) {
        // A 3 by 3 grid over the original 6 by 8 footprint, with
        // bilinear taps so a moving spark doesn't wink on and off.
        for (int x = -1; x <= 1; ++x) {
          for (int y = -1; y <= 1; ++y) {
            vec3 c = texture(source, uv + scale * vec2(x * 2., y * 2.6)).rgb;
            float hi = max(c.r, max(c.g, c.b)), lo = min(c.r, min(c.g, c.b));
            float luma = dot(c, vec3(.299, .587, .114));
            float amount = smoothstep(.75, .98, hi) * smoothstep(.41, .93, luma);
            result += c * amount * (.38 + .62 * (hi - lo)) / 9.;
          }
        }
      } else {
        vec2 direction = pass == 1 ? vec2(scale.x, 0.) : vec2(0., scale.y);
        result = texture(source, uv).rgb * .25;
        for (int i = -1; i <= 1; i += 2) {
          result += texture(source, uv + i * direction * 1.32).rgb * .30;
          result += texture(source, uv + i * direction * 3.17).rgb * .075;
        }
      }
      color = vec4(result, 1.);
    }
  )";
  // The black outlines on the toys step most visibly across diagonals.
  // Filter along those edges and preserve the fine printed arena textures.
  static constexpr const char *fragment = R"(
    #version 410 core
    uniform sampler2D source;
    uniform sampler2D lightMap;
    in vec2 uv;
    out vec4 color;
    float light(vec3 c) { return dot(c, vec3(.299, .587, .114)); }
    void main() {
      vec2 px = 1. / vec2(textureSize(source, 0));
      vec3 c = texture(source, uv).rgb;
      vec3 nw = texture(source, uv + px * vec2(-.63, -.63)).rgb;
      vec3 ne = texture(source, uv + px * vec2( .63, -.63)).rgb;
      vec3 sw = texture(source, uv + px * vec2(-.63,  .63)).rgb;
      vec3 se = texture(source, uv + px * vec2( .63,  .63)).rgb;
      vec2 slope = vec2(light(nw + sw - ne - se), light(nw + ne - sw - se));
      vec2 along = vec2(-slope.y, slope.x) / (max(abs(slope.x), abs(slope.y)) + .08);
      vec2 tap = along * px * .76;
      vec3 sides = .5 * (texture(source, uv + tap).rgb + texture(source, uv - tap).rgb);
      float edge = smoothstep(.11, .72, length(slope));
      vec3 detail = c - .25 * (nw + ne + sw + se);
      // Smooth low-contrast grain. Keep small printed details and
      // avoid bright fringes along the perimeter of a toy.
      float crisp = smoothstep(.045, .18, length(detail));
      c = mix(c + mix(-.23, .21, crisp) * detail, mix(c, sides, .54), edge);
      // Small midtone lift. Leave blacks, highlights and UI whites intact.
      vec3 glow = texture(lightMap, vec2(uv.x, 1. - uv.y)).rgb;
      c += .08 * c * (1. - c);
      c += .40 * glow * (1. - c) * smoothstep(.02, .14, light(c));
      color = vec4(c, 1.);
    }
  )";

  VTCompressionSessionRef session = nullptr;
  GLuint fbo = 0, target = 0, input = 0, program = 0, vao = 0;
  GLuint glowProgram = 0, lights[2]{};
  GLint pass = 0;
  int64_t frames = 0;
  std::atomic<bool> failed{false};
  void (*publish)(Bytes *) = nullptr;

  static void output(void *self, void *, OSStatus error, VTEncodeInfoFlags flags,
                     CMSampleBufferRef sample) {
    auto &out = *static_cast<Screen *>(self);
    if (flags & kVTEncodeInfo_FrameDropped) return;
    if (error || !sample || !out.packet(sample)) out.failed = true;
  }

  bool packet(CMSampleBufferRef sample) {
    auto description = CMSampleBufferGetFormatDescription(sample);
    auto data = CMSampleBufferGetDataBuffer(sample);
    if (!data || !description) return false;
    auto info = CMSampleBufferGetSampleAttachmentsArray(sample, false);
    bool key = !info || !CFDictionaryContainsKey(
        static_cast<CFDictionaryRef>(CFArrayGetValueAtIndex(info, 0)), kCMSampleAttachmentKey_NotSync);
    const size_t len = CMBlockBufferGetDataLength(data);
    Bytes bytes;
    bytes.reserve(len + 128);
    bytes.push_back(key ? 1 : 2);
    // VideoToolbox uses a length prefix. WebCodecs with no avcC expects
    // Annex B, including the parameter sets at every random access point.
    if (key) {
      for (int index : {0, 1}) {
        const uint8_t *p;
        size_t size;
        int prefix;
        if (CMVideoFormatDescriptionGetH264ParameterSetAtIndex(
                description, index, &p, &size, nullptr, &prefix) || prefix != 4) return false;
        bytes.insert(bytes.end(), {0, 0, 0, 1});
        bytes.insert(bytes.end(), p, p + size);
      }
    }
    size_t i = bytes.size();
    bytes.resize(i + len);
    if (CMBlockBufferCopyDataBytes(data, 0, len, bytes.data() + i)) return false;
    while (i < bytes.size()) {
      if (bytes.size() - i < 4) return false;
      auto *p = bytes.data() + i;
      uint32_t n = (uint32_t(p[0]) << 24) | (p[1] << 16) | (p[2] << 8) | p[3];
      if (!n || n > bytes.size() - i - 4) return false;
      p[0] = p[1] = p[2] = 0;
      p[3] = 1;
      i += 4 + n;
    }
    publish(new Bytes(std::move(bytes)));
    return true;
  }

  bool number(CFStringRef name, int value) {
    auto n = CFNumberCreate(nullptr, kCFNumberIntType, &value);
    auto result = VTSessionSetProperty(session, name, n);
    CFRelease(n);
    return !result;
  }

  static bool compile(GLuint program, GLenum type, const char *source) {
    auto shader = glCreateShader(type);
    glShaderSource(shader, 1, &source, nullptr);
    glCompileShader(shader);
    GLint ok;
    glGetShaderiv(shader, GL_COMPILE_STATUS, &ok);
    glAttachShader(program, shader);
    glDeleteShader(shader);
    return ok;
  }

  bool setupLight() {
    glowProgram = glCreateProgram();
    if (!compile(glowProgram, GL_VERTEX_SHADER, vertex) ||
        !compile(glowProgram, GL_FRAGMENT_SHADER, glowSource)) return false;
    glLinkProgram(glowProgram);
    GLint ok = 0;
    glGetProgramiv(glowProgram, GL_LINK_STATUS, &ok);
    if (!ok) return false;
    pass = glGetUniformLocation(glowProgram, "pass");
    glUseProgram(program);
    glUniform1i(glGetUniformLocation(program, "lightMap"), 1);
    glUseProgram(0);
    glGenTextures(2, lights);
    for (GLuint tex : lights) {
      glBindTexture(GL_TEXTURE_2D, tex);
      glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA8, lightW, lightH, 0, GL_RGBA, GL_UNSIGNED_BYTE, nullptr);
      glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
      glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
      glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
      glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    }
    glBindTexture(GL_TEXTURE_2D, 0);
    return !glGetError();
  }

  void drawLight() {
    glUseProgram(glowProgram);
    glViewport(0, 0, lightW, lightH);
    for (int i = 0; i < 3; ++i) {
      glFramebufferTexture2D(GL_DRAW_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, lights[i % 2], 0);
      glBindTexture(GL_TEXTURE_2D, i ? lights[(i - 1) % 2] : input);
      glUniform1i(pass, i);
      glDrawArrays(GL_TRIANGLES, 0, 3);
    }
  }

public:
  bool start(GLuint texture, void (*callback)(Bytes *)) {
    input = texture;
    publish = callback;
    program = glCreateProgram();
    if (!compile(program, GL_VERTEX_SHADER, vertex) ||
        !compile(program, GL_FRAGMENT_SHADER, fragment)) return false;
    glLinkProgram(program);
    GLint ok;
    glGetProgramiv(program, GL_LINK_STATUS, &ok);
    if (!ok) return false;
    glGenVertexArrays(1, &vao);
    glGenFramebuffers(1, &fbo);
    glGenTextures(1, &target);
    if (!setupLight()) return false;

    auto dict = [] {
      return CFDictionaryCreateMutable(nullptr, 0, &kCFTypeDictionaryKeyCallBacks,
                                       &kCFTypeDictionaryValueCallBacks);
    };
    auto options = dict(), attrs = dict(), surface = dict();
    CFDictionarySetValue(options, kVTVideoEncoderSpecification_RequireHardwareAcceleratedVideoEncoder, kCFBooleanTrue);
    CFDictionarySetValue(options, kVTVideoEncoderSpecification_EnableLowLatencyRateControl, kCFBooleanTrue);
    int pixel = kCVPixelFormatType_32BGRA;
    auto type = CFNumberCreate(nullptr, kCFNumberIntType, &pixel);
    CFDictionarySetValue(attrs, kCVPixelBufferPixelFormatTypeKey, type);
    CFDictionarySetValue(attrs, kCVPixelBufferIOSurfacePropertiesKey, surface);
    CFDictionarySetValue(attrs, kCVPixelBufferOpenGLCompatibilityKey, kCFBooleanTrue);
    OSStatus status = VTCompressionSessionCreate(nullptr, width, height, kCMVideoCodecType_H264,
         options, attrs, nullptr, output, this, &session);
    CFRelease(type);
    CFRelease(surface);
    CFRelease(attrs);
    CFRelease(options);
    if (status) return false;
    VTSessionSetProperty(session, kVTCompressionPropertyKey_RealTime, kCFBooleanTrue);
    VTSessionSetProperty(session, kVTCompressionPropertyKey_AllowFrameReordering, kCFBooleanFalse);
    VTSessionSetProperty(session, kVTCompressionPropertyKey_ProfileLevel, kVTProfileLevel_H264_High_AutoLevel);
    return number(kVTCompressionPropertyKey_ExpectedFrameRate, 60) &&
           number(kVTCompressionPropertyKey_MaxKeyFrameInterval, 60) &&
           number(kVTCompressionPropertyKey_AverageBitRate, 36000000) &&
           !VTCompressionSessionPrepareToEncodeFrames(session) && submit(true);
  }

  bool submit(bool warmup = false) {
    if (failed) return false;
    // The core may touch framebuffer zero during its first offscreen boot.
    // Check our own pass separately from this initial GL error.
    if (!frames) {
      GLenum error = glGetError();
      if (error != GL_NO_ERROR && error != GL_INVALID_FRAMEBUFFER_OPERATION) return false;
    }
    CVPixelBufferRef buffer;
    auto pool = VTCompressionSessionGetPixelBufferPool(session);
    if (!pool || CVPixelBufferPoolCreatePixelBuffer(nullptr, pool, &buffer)) return false;
    auto surface = CVPixelBufferGetIOSurface(buffer);
    // Keep a single GL command stream. A second shared GL context forces
    // the Apple Metal GL driver to wait for every resource hand-off.
    GLint oldFbo, oldVao, oldProgram, active, tex, rect, sampler, viewport[4];
    GLboolean mask[4];
    glGetIntegerv(GL_DRAW_FRAMEBUFFER_BINDING, &oldFbo);
    glGetIntegerv(GL_VERTEX_ARRAY_BINDING, &oldVao);
    glGetIntegerv(GL_CURRENT_PROGRAM, &oldProgram);
    glGetIntegerv(GL_ACTIVE_TEXTURE, &active);
    glGetIntegerv(GL_VIEWPORT, viewport);
    glGetBooleanv(GL_COLOR_WRITEMASK, mask);
    glActiveTexture(GL_TEXTURE0);
    glGetIntegerv(GL_TEXTURE_BINDING_2D, &tex);
    glGetIntegerv(GL_TEXTURE_BINDING_RECTANGLE, &rect);
    glGetIntegerv(GL_SAMPLER_BINDING, &sampler);
    constexpr GLenum flags[] = {GL_BLEND, GL_DEPTH_TEST, GL_CULL_FACE, GL_SCISSOR_TEST,
                                GL_COLOR_LOGIC_OP, GL_FRAMEBUFFER_SRGB, GL_STENCIL_TEST};
    GLboolean enabled[std::size(flags)];
    for (unsigned i = 0; i < std::size(flags); i++) {
      enabled[i] = glIsEnabled(flags[i]);
      if (enabled[i]) glDisable(flags[i]);
    }
    glBindTexture(GL_TEXTURE_RECTANGLE, target);
    bool ok = surface &&
        !CGLTexImageIOSurface2D(CGLGetCurrentContext(), GL_TEXTURE_RECTANGLE, GL_RGBA, width, height, GL_BGRA,
                              GL_UNSIGNED_INT_8_8_8_8_REV, surface, 0);
    if (ok) {
      glBindFramebuffer(GL_DRAW_FRAMEBUFFER, fbo);
      glBindVertexArray(vao);
      glBindSampler(0, 0);
      glColorMask(true, true, true, true);
      drawLight();
      glFramebufferTexture2D(GL_DRAW_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_RECTANGLE, target, 0);
      glUseProgram(program);
      glViewport(0, 0, width, height);
      GLint priorLight, priorSampler;
      glActiveTexture(GL_TEXTURE1);
      glGetIntegerv(GL_TEXTURE_BINDING_2D, &priorLight);
      glGetIntegerv(GL_SAMPLER_BINDING, &priorSampler);
      glBindSampler(1, 0);
      glBindTexture(GL_TEXTURE_2D, lights[0]);
      glActiveTexture(GL_TEXTURE0);
      glBindTexture(GL_TEXTURE_2D, input);
      glDrawArrays(GL_TRIANGLES, 0, 3);
      glActiveTexture(GL_TEXTURE1);
      glBindTexture(GL_TEXTURE_2D, priorLight);
      glBindSampler(1, priorSampler);
      glActiveTexture(GL_TEXTURE0);
      glFlush();
      ok = !glGetError();
    }
    glBindTexture(GL_TEXTURE_2D, tex);
    glBindTexture(GL_TEXTURE_RECTANGLE, rect);
    glBindSampler(0, sampler);
    glActiveTexture(active);
    glUseProgram(oldProgram);
    glBindVertexArray(oldVao);
    glBindFramebuffer(GL_DRAW_FRAMEBUFFER, oldFbo);
    glViewport(viewport[0], viewport[1], viewport[2], viewport[3]);
    glColorMask(mask[0], mask[1], mask[2], mask[3]);
    for (unsigned i = 0; i < std::size(flags); i++) if (enabled[i]) glEnable(flags[i]);
    // Compile the light and outline passes on the blank surface at boot.
    // The first visible frame can then go directly to the encoder.
    if (warmup) glFinish();
    else if (ok) {
      auto time = CMTimeMake(frames++ * 1001, 60000);
      ok = !VTCompressionSessionEncodeFrame(session, buffer, time, CMTimeMake(1001, 60000),
                                             nullptr, nullptr, nullptr);
    }
    CVPixelBufferRelease(buffer);
    return ok;
  }
};
