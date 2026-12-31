// One local child process per accelerated session. The process owns the core,
// the temporary Wii user directory and the entire selector checkpoint.
#include "libretro.h"
#include "video.h"
#include <node_api.h>
#include <dlfcn.h>
#include <pthread.h>
#include <unistd.h>
#include <cstdarg>
#include <cstdio>
#include <cstring>
#include <memory>
#include <mutex>
#include <string>

namespace {
using Bytes = std::vector<uint8_t>;
constexpr unsigned scale = 3, width = 640 * scale, height = 480 * scale;
const auto resolution = std::to_string(scale);
std::string game, systemDir, saveDir;
retro_hw_render_callback hw{};
retro_memory_descriptor ram[2]{};
napi_threadsafe_function deliver;
GLuint framebuffer, texture;
Screen screen;
Bytes state;
std::atomic<bool> presented{false}, geometryError{false};
// A retrace can deliver sound from Dolphin's CPU thread between two calls
// to retro_run, even when the game skipped drawing that field.
std::mutex audioLock;
std::vector<int16_t> pcm;

void logMessage(retro_log_level level, const char *fmt, ...) {
  if (level < RETRO_LOG_ERROR) return;
  va_list args;
  va_start(args, fmt);
  vfprintf(stderr, fmt, args);
  va_end(args);
}

bool environment(unsigned command, void *data) {
  switch (command) {
    case RETRO_ENVIRONMENT_SET_MEMORY_MAPS: {
      auto &map = *static_cast<retro_memory_map *>(data);
      if (map.num_descriptors != 2) return false;
      for (int i : {0, 1}) ram[i] = map.descriptors[i];
      return true;
    }
    case RETRO_ENVIRONMENT_GET_CAN_DUPE:
    case RETRO_ENVIRONMENT_GET_JIT_CAPABLE:
      *static_cast<bool *>(data) = true;
      return true;
    case RETRO_ENVIRONMENT_SET_PIXEL_FORMAT: return true;
    case RETRO_ENVIRONMENT_GET_LOG_INTERFACE:
      static_cast<retro_log_callback *>(data)->log = logMessage;
      return true;
    case RETRO_ENVIRONMENT_GET_SAVE_DIRECTORY:
      *static_cast<const char **>(data) = saveDir.c_str();
      return true;
    case RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY:
    case RETRO_ENVIRONMENT_GET_CORE_ASSETS_DIRECTORY:
      *static_cast<const char **>(data) = systemDir.c_str();
      return true;
    case RETRO_ENVIRONMENT_GET_VARIABLE: {
      auto &v = *static_cast<retro_variable *>(data);
      static const retro_variable options[] = {
        {"dolphin_widescreen", "enabled"}, {"dolphin_osd_enabled", "disabled"},
        {"dolphin_crop_overscan", "enabled"},
        {"dolphin_main_cpu_thread", "enabled"}, {"dolphin_efb_scale", resolution.c_str()},
        {"dolphin_max_anisotropy", "2"},
        {"dolphin_disable_copy_filter", "enabled"}, {"dolphin_force_true_color", "enabled"},
        {"dolphin_call_back_audio_method", "1"}, {"dolphin_dsu_enabled", "disabled"},
      };
      for (auto &option : options) {
        if (!strcmp(v.key, option.key)) { v.value = option.value; return true; }
      }
      v.value = nullptr;
      return false;
    }
    case RETRO_ENVIRONMENT_GET_CORE_OPTIONS_VERSION:
      *static_cast<unsigned *>(data) = 2;
      return true;
    case RETRO_ENVIRONMENT_GET_PREFERRED_HW_RENDER:
      *static_cast<retro_hw_context_type *>(data) = RETRO_HW_CONTEXT_OPENGL_CORE;
      return true;
    case RETRO_ENVIRONMENT_SET_HW_RENDER: {
      auto &context = *static_cast<retro_hw_render_callback *>(data);
      if (context.context_type != RETRO_HW_CONTEXT_OPENGL_CORE) return false;
      context.get_current_framebuffer = []() -> uintptr_t { return framebuffer; };
      context.get_proc_address = [](const char *symbol) {
        return reinterpret_cast<retro_proc_address_t>(dlsym(RTLD_DEFAULT, symbol));
      };
      hw = context;
      return true;
    }
    default: return false;
  }
}

napi_value fail(napi_env env, const char *text) {
  napi_throw_error(env, nullptr, text);
  return nullptr;
}

void queueFrame(Bytes *bytes) {
  if (napi_call_threadsafe_function(deliver, bytes, napi_tsfn_nonblocking) != napi_ok) delete bytes;
}

void sendFrame(napi_env env, napi_value callback, void *, void *data) {
  std::unique_ptr<Bytes> bytes(static_cast<Bytes *>(data));
  if (!env || !callback) return;
  napi_value receiver, packet;
  napi_get_undefined(env, &receiver);
  napi_create_buffer_copy(env, bytes->size(), bytes->data(), nullptr, &packet);
  napi_call_function(env, receiver, callback, 1, &packet, nullptr);
}

napi_value start(napi_env env, napi_callback_info info) {
  napi_value callback, name, memory;
  size_t argc = 1;
  napi_get_cb_info(env, info, &argc, &callback, nullptr, nullptr);
  char dir[4096];
  if (!argc || !game.empty() || !getcwd(dir, sizeof dir)) return fail(env, "Invalid game session.");
  game = std::string(dir) + "/game.wad";
  systemDir = std::string(dir) + "/system";
  saveDir = std::string(dir) + "/save";
  pthread_set_qos_class_self_np(QOS_CLASS_USER_INTERACTIVE, 0);
  CGLContextObj context;
  CGLPixelFormatObj format;
  GLint count;
  CGLPixelFormatAttribute attr[] = { kCGLPFAOpenGLProfile, CGLPixelFormatAttribute(kCGLOGLPVersion_GL4_Core),
                                     kCGLPFAAccelerated, CGLPixelFormatAttribute(0) };
  if (CGLChoosePixelFormat(attr, &format, &count) || !count ||
      CGLCreateContext(format, nullptr, &context) || CGLSetCurrentContext(context))
    return fail(env, "The Mac could not open the graphics context.");
  glGenFramebuffers(1, &framebuffer);
  glBindFramebuffer(GL_FRAMEBUFFER, framebuffer);
  glGenTextures(1, &texture);
  glBindTexture(GL_TEXTURE_2D, texture);
  glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA8, width, height, 0, GL_RGBA, GL_UNSIGNED_BYTE, nullptr);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
  glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, texture, 0);
  if (glCheckFramebufferStatus(GL_FRAMEBUFFER) != GL_FRAMEBUFFER_COMPLETE)
    return fail(env, "The Mac could not allocate the HD framebuffer.");
  glClear(GL_COLOR_BUFFER_BIT);
  glBindFramebuffer(GL_FRAMEBUFFER, 0);
  napi_create_string_utf8(env, "Rumble frame", NAPI_AUTO_LENGTH, &name);
  if (napi_create_threadsafe_function(env, callback, nullptr, name, 8, 1, nullptr, nullptr, nullptr,
                                      sendFrame, &deliver) != napi_ok ||
      !screen.start(texture, queueFrame))
    return fail(env, "The Mac could not start its video encoder.");
  CGLReleasePixelFormat(format);

  retro_set_environment(environment);
  retro_set_video_refresh([](const void *p, unsigned w, unsigned h, size_t) {
    if (p != RETRO_HW_FRAME_BUFFER_VALID) return;
    if (w != width || h != height) {
      fprintf(stderr, "Unexpected frame %u x %u\n", w, h);
      geometryError = true;
    }
    presented = true;
  });
  retro_set_audio_sample([](int16_t, int16_t) {});
  retro_set_audio_sample_batch([](const int16_t *samples, size_t n) -> size_t {
    std::lock_guard<std::mutex> guard(audioLock);
    if (n <= 8192 - pcm.size() / 2) pcm.insert(pcm.end(), samples, samples + n * 2);
    return n;
  });
  retro_set_input_poll([]() {});
  retro_set_input_state([](unsigned, unsigned, unsigned, unsigned) -> int16_t { return 0; });
  retro_init();
  retro_game_info image{game.c_str(), nullptr, 0, nullptr};
  if (!retro_load_game(&image) || !hw.context_reset) return fail(env, "WiiWare could not start.");
  hw.context_reset();
  retro_system_av_info av;
  retro_get_system_av_info(&av);
  if (av.timing.sample_rate != 48000 || av.timing.fps < 59.9 || av.timing.fps > 60.1)
    return fail(env, "Unexpected Wii audio or clock rate.");
  retro_run();  // This core exposes its two memory banks on the first retrace.
  napi_create_array_with_length(env, 2, &memory);
  for (int i : {0, 1}) {
    napi_value bank;
    if (ram[i].len != (i ? 0x4000000 : 0x1800000) || !ram[i].ptr ||
        ram[i].start != (i ? 0x90000000 : 0x80000000) ||
        napi_create_external_arraybuffer(env, ram[i].ptr, ram[i].len, nullptr, nullptr, &bank) != napi_ok)
      return fail(env, "Unexpected Wii memory layout.");
    napi_set_element(env, memory, i, bank);
  }
  return memory;
}

napi_value step(napi_env env, napi_callback_info info) {
  napi_value args[2], result;
  size_t argc = 2;
  bool draw, audio;
  if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || argc != 2 ||
      napi_get_value_bool(env, args[0], &draw) != napi_ok ||
      napi_get_value_bool(env, args[1], &audio) != napi_ok) return fail(env, "Invalid frame options.");
  presented = false;
  geometryError = false;
  retro_run();
  if (draw && geometryError) return fail(env, "Unexpected screen size.");
  if (draw && presented && !screen.submit()) return fail(env, "The HD video encoder stopped.");
  std::lock_guard<std::mutex> guard(audioLock);
  if (!audio || pcm.empty()) napi_get_null(env, &result);
  else napi_create_buffer_copy(env, pcm.size() * sizeof(int16_t), pcm.data(), nullptr, &result);
  pcm.clear();
  return result;
}

napi_value save(napi_env env, napi_callback_info) {
  size_t size = retro_serialize_size();
  if (!size || size > 300 * 1024 * 1024) return fail(env, "Invalid selector state size.");
  state.resize(size);
  if (!retro_serialize(state.data(), size)) return fail(env, "Could not save the selector.");
  return nullptr;
}

napi_value restore(napi_env env, napi_callback_info) {
  napi_value result;
  napi_get_boolean(env, !state.empty() && retro_unserialize(state.data(), state.size()), &result);
  return result;
}

// The host owns the process lifetime. Stop all emulation threads and release
// their memory together, before the host removes the session directory.
napi_value stop(napi_env, napi_callback_info) {
  _exit(0);
}
} // namespace

NAPI_MODULE_INIT() {
  for (auto pair : {std::pair<const char *, napi_callback>{"start", start}, {"step", step},
                    {"save", save}, {"restore", restore}, {"stop", stop}}) {
    napi_value callback;
    napi_create_function(env, pair.first, NAPI_AUTO_LENGTH, pair.second, nullptr, &callback);
    napi_set_named_property(env, exports, pair.first, callback);
  }
  return exports;
}
