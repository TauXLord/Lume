// Native macOS Core Audio Process Tap bridge (macOS 14.2+).
// Output is ephemeral interleaved stereo f32le, 48 kHz on stdout.
#import <AppKit/AppKit.h>
#import <AudioToolbox/AudioToolbox.h>
#import <CoreAudio/AudioHardwareTapping.h>
#import <CoreAudio/CATapDescription.h>
#import <CoreAudio/CoreAudio.h>
#import <Foundation/Foundation.h>

#include <errno.h>
#include <fcntl.h>
#include <libproc.h>
#include <poll.h>
#include <signal.h>
#include <stdatomic.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/sysctl.h>
#include <unistd.h>

#define LUME_RING_CAP (256u * 1024u)
#define LUME_RING_MASK (LUME_RING_CAP - 1u)
#define LUME_CHUNK_BYTES 3840u /* 480 stereo f32 frames = 10 ms at 48 kHz */
#define LUME_MAX_CONVERT_FRAMES 8192u
#define LUME_NO_MORE_DATA ((OSStatus)0x6E6F6474) /* 'nodt' */

typedef void (*lume_session_cb)(uint32_t pid, const char *label, void *ctx);

static atomic_bool g_stop = false;
static int g_signal_fd = -1;

static void handle_stop_signal(int sig) {
    (void)sig;
    atomic_store_explicit(&g_stop, true, memory_order_release);
    int fd = g_signal_fd;
    if (fd >= 0) {
        char b = 1;
        ssize_t ignored = write(fd, &b, 1);
        (void)ignored;
    }
}

static void set_err(char *buf, size_t cap, const char *msg) {
    if (!buf || cap == 0) return;
    snprintf(buf, cap, "%s", msg ? msg : "Erro de áudio no macOS");
}

static void set_osstatus_err(char *buf, size_t cap, const char *step, OSStatus st) {
    if (!buf || cap == 0) return;
    snprintf(buf, cap, "%s (OSStatus %d)", step, (int)st);
}

static NSString *app_name_from_path(pid_t pid) {
    char pathBuf[PROC_PIDPATHINFO_MAXSIZE];
    int n = proc_pidpath(pid, pathBuf, sizeof(pathBuf));
    if (n <= 0) return nil;
    NSString *path = [[NSString alloc] initWithBytes:pathBuf length:(NSUInteger)n encoding:NSUTF8StringEncoding];
    if (!path.length) return nil;
    NSArray<NSString *> *parts = [path pathComponents];
    for (NSString *part in parts) {
        if ([part hasSuffix:@".app"] && part.length > 4) {
            return [part substringToIndex:part.length - 4];
        }
    }
    return nil;
}

static NSString *regular_app_name(pid_t pid) {
    NSRunningApplication *app = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
    if (app && app.activationPolicy == NSApplicationActivationPolicyRegular && app.localizedName.length > 0) {
        return app.localizedName;
    }
    return nil;
}

static pid_t parent_pid_of(pid_t pid) {
    struct proc_bsdinfo info;
    int ret = proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, (int)sizeof(info));
    if (ret == (int)sizeof(info)) {
        return (pid_t)info.pbi_ppid;
    }
    return 0;
}

static NSString *resolve_app_label(pid_t pid, NSString *bundleID) {
    NSString *direct = regular_app_name(pid);
    if (direct.length > 0) return direct;

    pid_t cur = pid;
    for (int depth = 0; depth < 8; depth++) {
        pid_t ppid = parent_pid_of(cur);
        if (ppid <= 1 || ppid == cur) break;
        NSString *parentApp = regular_app_name(ppid);
        if (parentApp.length > 0) return parentApp;
        cur = ppid;
    }

    NSString *fromPath = app_name_from_path(pid);
    if (fromPath.length > 0) return fromPath;

    NSRunningApplication *anyApp = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
    if (anyApp.localizedName.length > 0) return anyApp.localizedName;

    if (bundleID.length > 0 && [bundleID hasPrefix:@"com.apple.WebKit."]) {
        return @"Safari / WebKit";
    }

    char nameBuf[256];
    memset(nameBuf, 0, sizeof(nameBuf));
    if (proc_name(pid, nameBuf, (uint32_t)sizeof(nameBuf)) > 0 && nameBuf[0] != '\0') {
        NSString *pname = [NSString stringWithUTF8String:nameBuf];
        if (pname.length > 0) return pname;
    }

    if (bundleID.length > 0) {
        NSArray<NSString *> *parts = [bundleID componentsSeparatedByString:@"."];
        NSString *last = parts.lastObject;
        return last.length > 0 ? last : bundleID;
    }

    return @"Áudio";
}

static OSStatus get_process_object_list(AudioObjectID **outList, UInt32 *outCount) {
    *outList = NULL;
    *outCount = 0;

    AudioObjectPropertyAddress addr = {
        kAudioHardwarePropertyProcessObjectList,
        kAudioObjectPropertyScopeGlobal,
        kAudioObjectPropertyElementMain
    };
    UInt32 size = 0;
    OSStatus st = AudioObjectGetPropertyDataSize(kAudioObjectSystemObject, &addr, 0, NULL, &size);
    if (st != noErr || size == 0) {
        return st;
    }

    AudioObjectID *objs = (AudioObjectID *)calloc(1, size);
    if (!objs) return kAudioHardwareUnspecifiedError;

    st = AudioObjectGetPropertyData(kAudioObjectSystemObject, &addr, 0, NULL, &size, objs);
    if (st != noErr) {
        free(objs);
        return st;
    }

    *outList = objs;
    *outCount = size / (UInt32)sizeof(AudioObjectID);
    return noErr;
}

static NSSet<NSNumber *> *collect_process_tree(pid_t rootPid) {
    NSMutableSet<NSNumber *> *tree = [NSMutableSet setWithObject:@(rootPid)];

    int mib[3] = { CTL_KERN, KERN_PROC, KERN_PROC_ALL };
    size_t len = 0;
    if (sysctl(mib, 3, NULL, &len, NULL, 0) != 0 || len == 0) {
        return tree;
    }
    len += len / 8;
    struct kinfo_proc *procs = (struct kinfo_proc *)malloc(len);
    if (!procs) return tree;

    if (sysctl(mib, 3, procs, &len, NULL, 0) != 0) {
        free(procs);
        return tree;
    }

    size_t count = len / sizeof(struct kinfo_proc);
    bool added = true;
    while (added && tree.count < 256) {
        added = false;
        for (size_t i = 0; i < count; i++) {
            pid_t p = procs[i].kp_proc.p_pid;
            pid_t pp = procs[i].kp_eproc.e_ppid;
            if (p <= 0) continue;
            NSNumber *pNum = @(p);
            if (![tree containsObject:pNum] && [tree containsObject:@(pp)]) {
                [tree addObject:pNum];
                added = true;
                if (tree.count >= 256) break;
            }
        }
    }

    free(procs);
    return tree;
}

static NSArray<NSNumber *> *resolve_tap_process_objects(pid_t rootPid) {
    NSSet<NSNumber *> *pids = collect_process_tree(rootPid);
    NSMutableSet<NSNumber *> *seen = [NSMutableSet set];
    NSMutableArray<NSNumber *> *result = [NSMutableArray array];

    AudioObjectPropertyAddress translateAddr = {
        kAudioHardwarePropertyTranslatePIDToProcessObject,
        kAudioObjectPropertyScopeGlobal,
        kAudioObjectPropertyElementMain
    };

    for (NSNumber *pidNum in pids) {
        pid_t p = (pid_t)pidNum.intValue;
        AudioObjectID obj = kAudioObjectUnknown;
        UInt32 outSize = sizeof(obj);
        OSStatus st = AudioObjectGetPropertyData(
            kAudioObjectSystemObject,
            &translateAddr,
            (UInt32)sizeof(p),
            &p,
            &outSize,
            &obj
        );
        if (st == noErr && obj != kAudioObjectUnknown) {
            NSNumber *objNum = @(obj);
            if (![seen containsObject:objNum]) {
                [seen addObject:objNum];
                [result addObject:objNum];
            }
        }
    }

    AudioObjectID *allObjs = NULL;
    UInt32 allCount = 0;
    if (get_process_object_list(&allObjs, &allCount) == noErr && allObjs) {
        AudioObjectPropertyAddress pidAddr = {
            kAudioProcessPropertyPID,
            kAudioObjectPropertyScopeGlobal,
            kAudioObjectPropertyElementMain
        };
        for (UInt32 i = 0; i < allCount; i++) {
            pid_t p = 0;
            UInt32 psz = sizeof(p);
            if (AudioObjectGetPropertyData(allObjs[i], &pidAddr, 0, NULL, &psz, &p) == noErr &&
                [pids containsObject:@(p)]) {
                NSNumber *objNum = @(allObjs[i]);
                if (![seen containsObject:objNum]) {
                    [seen addObject:objNum];
                    [result addObject:objNum];
                }
            }
        }
        free(allObjs);
    }

    return result;
}

static bool any_pid_alive(NSSet<NSNumber *> *pids) {
    for (NSNumber *pidNum in pids) {
        pid_t p = (pid_t)pidNum.intValue;
        if (p <= 0) continue;
        if (kill(p, 0) == 0 || errno == EPERM) {
            return true;
        }
    }
    return false;
}

int lume_macos_sessions(lume_session_cb cb, void *ctx, char *err_buf, size_t err_cap) {
    if (!cb) {
        set_err(err_buf, err_cap, "Callback ausente");
        return -1;
    }

    @autoreleasepool {
        AudioObjectID *objs = NULL;
        UInt32 count = 0;
        OSStatus st = get_process_object_list(&objs, &count);
        if (st != noErr) {
            set_osstatus_err(err_buf, err_cap, "Falha ao consultar processos de áudio", st);
            return -1;
        }
        if (!objs || count == 0) {
            free(objs);
            return 0;
        }

        pid_t selfPid = getpid();
        AudioObjectPropertyAddress outAddr = {
            kAudioProcessPropertyIsRunningOutput,
            kAudioObjectPropertyScopeGlobal,
            kAudioObjectPropertyElementMain
        };
        AudioObjectPropertyAddress pidAddr = {
            kAudioProcessPropertyPID,
            kAudioObjectPropertyScopeGlobal,
            kAudioObjectPropertyElementMain
        };
        AudioObjectPropertyAddress bidAddr = {
            kAudioProcessPropertyBundleID,
            kAudioObjectPropertyScopeGlobal,
            kAudioObjectPropertyElementMain
        };

        for (UInt32 i = 0; i < count; i++) {
            AudioObjectID obj = objs[i];

            UInt32 isOut = 0;
            UInt32 sz = sizeof(isOut);
            if (AudioObjectGetPropertyData(obj, &outAddr, 0, NULL, &sz, &isOut) != noErr || isOut == 0) {
                continue;
            }

            pid_t pid = 0;
            sz = sizeof(pid);
            if (AudioObjectGetPropertyData(obj, &pidAddr, 0, NULL, &sz, &pid) != noErr ||
                pid <= 0 || pid == selfPid) {
                continue;
            }

            CFStringRef cfBid = NULL;
            sz = sizeof(cfBid);
            NSString *bundleID = nil;
            if (AudioObjectGetPropertyData(obj, &bidAddr, 0, NULL, &sz, &cfBid) == noErr && cfBid) {
                bundleID = (__bridge_transfer NSString *)cfBid;
            }

            NSString *label = resolve_app_label(pid, bundleID);
            const char *utf8 = label.UTF8String;
            if (utf8 && utf8[0] != '\0') {
                cb((uint32_t)pid, utf8, ctx);
            }
        }

        free(objs);
    }

    return 0;
}

typedef struct {
    const AudioBufferList *srcList;
    UInt32 firstBuffer;
    UInt32 bufferCount;
    UInt32 bytesPerFrame;
    UInt32 totalFrames;
    UInt32 consumedFrames;
} LumeConvertInput;

typedef struct {
    uint8_t ring[LUME_RING_CAP];
    atomic_size_t read_pos;
    atomic_size_t write_pos;
    int wake_write_fd;

    AudioStreamBasicDescription srcFormat;
    AudioConverterRef converter;
    bool directCopy;
    UInt32 firstBuffer;
    UInt32 bufferCount;

    float *convertOut;
    UInt32 convertOutFrames;
} LumeCaptureState;

static inline void ring_push(LumeCaptureState *s, const uint8_t *data, size_t len) {
    len &= ~(size_t)7u;
    if (len == 0) return;

    size_t w = atomic_load_explicit(&s->write_pos, memory_order_relaxed);
    size_t r = atomic_load_explicit(&s->read_pos, memory_order_acquire);
    size_t avail = LUME_RING_CAP - (w - r);
    if (len > avail) {
        len = avail & ~(size_t)7u;
    }
    if (len == 0) return;

    size_t idx = w & LUME_RING_MASK;
    size_t first = LUME_RING_CAP - idx;
    if (first > len) first = len;
    memcpy(s->ring + idx, data, first);
    if (len > first) {
        memcpy(s->ring, data + first, len - first);
    }

    atomic_store_explicit(&s->write_pos, w + len, memory_order_release);

    char b = 1;
    ssize_t ignored = write(s->wake_write_fd, &b, 1);
    (void)ignored;
}

static OSStatus convert_input_proc(
    AudioConverterRef inAudioConverter,
    UInt32 *ioNumberDataPackets,
    AudioBufferList *ioData,
    AudioStreamPacketDescription **outDataPacketDescription,
    void *inUserData
) {
    (void)inAudioConverter;
    (void)outDataPacketDescription;
    LumeConvertInput *in = (LumeConvertInput *)inUserData;

    if (in->consumedFrames >= in->totalFrames) {
        *ioNumberDataPackets = 0;
        return LUME_NO_MORE_DATA;
    }

    UInt32 remaining = in->totalFrames - in->consumedFrames;
    UInt32 toProvide = *ioNumberDataPackets;
    if (toProvide > remaining) toProvide = remaining;

    UInt32 byteOffset = in->consumedFrames * in->bytesPerFrame;
    UInt32 provideBytes = toProvide * in->bytesPerFrame;
    UInt32 nBufs = ioData->mNumberBuffers;
    if (nBufs > in->bufferCount) nBufs = in->bufferCount;

    for (UInt32 i = 0; i < nBufs; i++) {
        const AudioBuffer *src = &in->srcList->mBuffers[in->firstBuffer + i];
        if (!src->mData || byteOffset + provideBytes > src->mDataByteSize) {
            *ioNumberDataPackets = 0;
            return LUME_NO_MORE_DATA;
        }
        ioData->mBuffers[i].mNumberChannels = src->mNumberChannels;
        ioData->mBuffers[i].mDataByteSize = provideBytes;
        ioData->mBuffers[i].mData = (uint8_t *)src->mData + byteOffset;
    }

    in->consumedFrames += toProvide;
    *ioNumberDataPackets = toProvide;
    return noErr;
}

static OSStatus capture_io_proc(
    AudioObjectID inDevice,
    const AudioTimeStamp *inNow,
    const AudioBufferList *inInputData,
    const AudioTimeStamp *inInputTime,
    AudioBufferList *outOutputData,
    const AudioTimeStamp *inOutputTime,
    void *inClientData
) {
    (void)inDevice;
    (void)inNow;
    (void)inInputTime;
    (void)outOutputData;
    (void)inOutputTime;

    LumeCaptureState *s = (LumeCaptureState *)inClientData;
    if (!s || !inInputData || inInputData->mNumberBuffers == 0) return noErr;
    if (s->firstBuffer + s->bufferCount > inInputData->mNumberBuffers) return noErr;

    const AudioBuffer *first = &inInputData->mBuffers[s->firstBuffer];
    if (!first->mData || first->mDataByteSize == 0 || s->srcFormat.mBytesPerFrame == 0) {
        return noErr;
    }

    if (s->directCopy) {
        ring_push(s, (const uint8_t *)first->mData, first->mDataByteSize);
        return noErr;
    }

    if (!s->converter || !s->convertOut) return noErr;

    LumeConvertInput input = {
        .srcList = inInputData,
        .firstBuffer = s->firstBuffer,
        .bufferCount = s->bufferCount,
        .bytesPerFrame = s->srcFormat.mBytesPerFrame,
        .totalFrames = first->mDataByteSize / s->srcFormat.mBytesPerFrame,
        .consumedFrames = 0
    };

    if (input.totalFrames == 0) return noErr;

    while (input.consumedFrames < input.totalFrames) {
        UInt32 outFrames = s->convertOutFrames;
        AudioBufferList outList;
        outList.mNumberBuffers = 1;
        outList.mBuffers[0].mNumberChannels = 2;
        outList.mBuffers[0].mDataByteSize = outFrames * 8u;
        outList.mBuffers[0].mData = s->convertOut;

        OSStatus st = AudioConverterFillComplexBuffer(
            s->converter,
            convert_input_proc,
            &input,
            &outFrames,
            &outList,
            NULL
        );

        if (outFrames > 0) {
            ring_push(s, (const uint8_t *)s->convertOut, (size_t)outFrames * 8u);
        }

        if (st == LUME_NO_MORE_DATA) {
            break;
        }
        if (st != noErr || outFrames == 0) {
            break;
        }
    }

    return noErr;
}

static bool write_all_stdout(const uint8_t *buf, size_t len) {
    size_t sent = 0;
    while (sent < len) {
        ssize_t n = write(STDOUT_FILENO, buf + sent, len - sent);
        if (n > 0) {
            sent += (size_t)n;
        } else if (n < 0 && errno == EINTR) {
            if (atomic_load_explicit(&g_stop, memory_order_acquire)) return false;
            continue;
        } else {
            return false;
        }
    }
    return true;
}

static NSString *default_output_device_uid(void) {
    AudioObjectPropertyAddress devAddr = {
        kAudioHardwarePropertyDefaultOutputDevice,
        kAudioObjectPropertyScopeGlobal,
        kAudioObjectPropertyElementMain
    };
    AudioObjectID devID = kAudioObjectUnknown;
    UInt32 sz = sizeof(devID);
    if (AudioObjectGetPropertyData(kAudioObjectSystemObject, &devAddr, 0, NULL, &sz, &devID) != noErr ||
        devID == kAudioObjectUnknown) {
        return nil;
    }
    AudioObjectPropertyAddress uidAddr = {
        kAudioDevicePropertyDeviceUID,
        kAudioObjectPropertyScopeGlobal,
        kAudioObjectPropertyElementMain
    };
    CFStringRef cfUid = NULL;
    sz = sizeof(cfUid);
    if (AudioObjectGetPropertyData(devID, &uidAddr, 0, NULL, &sz, &cfUid) != noErr || !cfUid) {
        return nil;
    }
    return (__bridge_transfer NSString *)cfUid;
}

static bool query_input_buffer_slice(
    AudioObjectID aggID,
    const AudioStreamBasicDescription *fmt,
    UInt32 *outFirstBuf,
    UInt32 *outBufCount
) {
    bool nonInterleaved = (fmt->mFormatFlags & kAudioFormatFlagIsNonInterleaved) != 0;
    UInt32 tapBufs = nonInterleaved ? fmt->mChannelsPerFrame : 1u;
    if (tapBufs == 0) tapBufs = 1u;

    AudioObjectPropertyAddress cfgAddr = {
        kAudioDevicePropertyStreamConfiguration,
        kAudioDevicePropertyScopeInput,
        kAudioObjectPropertyElementMain
    };
    UInt32 size = 0;
    if (AudioObjectGetPropertyDataSize(aggID, &cfgAddr, 0, NULL, &size) != noErr || size == 0) {
        *outFirstBuf = 0;
        *outBufCount = tapBufs;
        return true;
    }

    AudioBufferList *list = (AudioBufferList *)malloc(size);
    if (!list) return false;

    OSStatus st = AudioObjectGetPropertyData(aggID, &cfgAddr, 0, NULL, &size, list);
    UInt32 total = (st == noErr) ? list->mNumberBuffers : tapBufs;
    free(list);

    if (total < tapBufs) {
        *outFirstBuf = 0;
        *outBufCount = total > 0 ? total : 1u;
        return total > 0;
    }

    // Sub-taps are appended after any sub-device input streams in the aggregate device.
    *outFirstBuf = total - tapBufs;
    *outBufCount = tapBufs;
    return true;
}

int lume_macos_capture(uint32_t pid, int include_mode, char *err_buf, size_t err_cap) {
    if (pid == 0) {
        set_err(err_buf, err_cap, "PID inválido");
        return -1;
    }

    atomic_store_explicit(&g_stop, false, memory_order_release);
    signal(SIGPIPE, SIG_IGN);

    int wakePipe[2] = { -1, -1 };
    if (pipe(wakePipe) != 0) {
        set_err(err_buf, err_cap, "Falha ao inicializar pipe interno");
        return -1;
    }
    fcntl(wakePipe[0], F_SETFL, O_NONBLOCK);
    fcntl(wakePipe[1], F_SETFL, O_NONBLOCK);

    g_signal_fd = wakePipe[1];
    struct sigaction sa;
    memset(&sa, 0, sizeof(sa));
    sa.sa_handler = handle_stop_signal;
    sigaction(SIGTERM, &sa, NULL);
    sigaction(SIGINT, &sa, NULL);

    AudioObjectID tapID = kAudioObjectUnknown;
    AudioObjectID aggID = kAudioObjectUnknown;
    AudioDeviceIOProcID ioProcID = NULL;
    bool started = false;
    int rc = -1;

    LumeCaptureState *state = (LumeCaptureState *)calloc(1, sizeof(LumeCaptureState));
    if (!state) {
        set_err(err_buf, err_cap, "Sem memória para captura de áudio");
        goto cleanup;
    }
    atomic_init(&state->read_pos, 0);
    atomic_init(&state->write_pos, 0);
    state->wake_write_fd = wakePipe[1];

    @autoreleasepool {
        NSSet<NSNumber *> *watchedPids = collect_process_tree((pid_t)pid);
        NSArray<NSNumber *> *targetObjs = resolve_tap_process_objects((pid_t)pid);
        if (include_mode && targetObjs.count == 0) {
            set_err(err_buf, err_cap, "O aplicativo de áudio não está ativo");
            goto cleanup;
        }

        CATapDescription *desc = include_mode
            ? [[CATapDescription alloc] initStereoMixdownOfProcesses:targetObjs]
            : [[CATapDescription alloc] initStereoGlobalTapButExcludeProcesses:targetObjs];
        if (!desc) {
            set_err(err_buf, err_cap, "Falha ao criar descrição do tap de áudio");
            goto cleanup;
        }

        desc.UUID = [NSUUID UUID];
        desc.name = @"Lume Audio Tap";
        desc.privateTap = YES;
        desc.muteBehavior = CATapUnmuted;

        OSStatus st = AudioHardwareCreateProcessTap(desc, &tapID);
        if (st != noErr || tapID == kAudioObjectUnknown) {
            set_osstatus_err(err_buf, err_cap, "Permissão ou falha ao criar tap de áudio", st);
            goto cleanup;
        }

        CFStringRef cfTapUid = NULL;
        UInt32 uidSize = sizeof(cfTapUid);
        AudioObjectPropertyAddress tapUidAddr = {
            kAudioTapPropertyUID,
            kAudioObjectPropertyScopeGlobal,
            kAudioObjectPropertyElementMain
        };
        NSString *tapUID = desc.UUID.UUIDString;
        if (AudioObjectGetPropertyData(tapID, &tapUidAddr, 0, NULL, &uidSize, &cfTapUid) == noErr && cfTapUid) {
            tapUID = (__bridge_transfer NSString *)cfTapUid;
        }

        AudioStreamBasicDescription tapFmt;
        memset(&tapFmt, 0, sizeof(tapFmt));
        UInt32 fmtSize = sizeof(tapFmt);
        AudioObjectPropertyAddress tapFmtAddr = {
            kAudioTapPropertyFormat,
            kAudioObjectPropertyScopeGlobal,
            kAudioObjectPropertyElementMain
        };
        st = AudioObjectGetPropertyData(tapID, &tapFmtAddr, 0, NULL, &fmtSize, &tapFmt);
        if (st != noErr || tapFmt.mSampleRate <= 0 || tapFmt.mChannelsPerFrame == 0) {
            set_osstatus_err(err_buf, err_cap, "Falha ao ler formato do tap de áudio", st);
            goto cleanup;
        }

        // Prefer a tap-only private aggregate device to avoid opening Bluetooth HFP
        // microphones or bleeding sub-device input channels into the capture stream.
        NSDictionary *tapEntry = @{
            @kAudioSubTapUIDKey: tapUID,
            @kAudioSubTapDriftCompensationKey: @YES
        };
        NSDictionary *aggDesc = @{
            @kAudioAggregateDeviceNameKey: @"Lume Audio Capture",
            @kAudioAggregateDeviceUIDKey: [NSUUID UUID].UUIDString,
            @kAudioAggregateDeviceIsPrivateKey: @YES,
            @kAudioAggregateDeviceIsStackedKey: @NO,
            @kAudioAggregateDeviceTapAutoStartKey: @YES,
            @kAudioAggregateDeviceTapListKey: @[ tapEntry ]
        };

        st = AudioHardwareCreateAggregateDevice((__bridge CFDictionaryRef)aggDesc, &aggID);
        if (st != noErr || aggID == kAudioObjectUnknown) {
            NSString *outUID = default_output_device_uid();
            if (outUID.length > 0) {
                NSDictionary *fallbackDesc = @{
                    @kAudioAggregateDeviceNameKey: @"Lume Audio Capture",
                    @kAudioAggregateDeviceUIDKey: [NSUUID UUID].UUIDString,
                    @kAudioAggregateDeviceMainSubDeviceKey: outUID,
                    @kAudioAggregateDeviceIsPrivateKey: @YES,
                    @kAudioAggregateDeviceIsStackedKey: @NO,
                    @kAudioAggregateDeviceTapAutoStartKey: @YES,
                    @kAudioAggregateDeviceSubDeviceListKey: @[ @{ @kAudioSubDeviceUIDKey: outUID } ],
                    @kAudioAggregateDeviceTapListKey: @[ tapEntry ]
                };
                st = AudioHardwareCreateAggregateDevice((__bridge CFDictionaryRef)fallbackDesc, &aggID);
            }
        }
        if (st != noErr || aggID == kAudioObjectUnknown) {
            set_osstatus_err(err_buf, err_cap, "Falha ao criar dispositivo agregado de captura", st);
            goto cleanup;
        }

        state->srcFormat = tapFmt;
        if (!query_input_buffer_slice(aggID, &state->srcFormat, &state->firstBuffer, &state->bufferCount)) {
            set_err(err_buf, err_cap, "Dispositivo de captura sem fluxo de entrada");
            goto cleanup;
        }

        AudioStreamBasicDescription dstFmt;
        memset(&dstFmt, 0, sizeof(dstFmt));
        dstFmt.mSampleRate = 48000.0;
        dstFmt.mFormatID = kAudioFormatLinearPCM;
        dstFmt.mFormatFlags = kAudioFormatFlagIsFloat | kAudioFormatFlagIsPacked;
        dstFmt.mBytesPerPacket = 8;
        dstFmt.mFramesPerPacket = 1;
        dstFmt.mBytesPerFrame = 8;
        dstFmt.mChannelsPerFrame = 2;
        dstFmt.mBitsPerChannel = 32;

        bool isFloat = (state->srcFormat.mFormatFlags & kAudioFormatFlagIsFloat) != 0;
        bool isBigEndian = (state->srcFormat.mFormatFlags & kAudioFormatFlagIsBigEndian) != 0;
        bool isNonInterleaved = (state->srcFormat.mFormatFlags & kAudioFormatFlagIsNonInterleaved) != 0;
        state->directCopy = (
            state->srcFormat.mFormatID == kAudioFormatLinearPCM &&
            state->srcFormat.mSampleRate == 48000.0 &&
            state->srcFormat.mChannelsPerFrame == 2 &&
            state->srcFormat.mBitsPerChannel == 32 &&
            state->srcFormat.mBytesPerFrame == 8 &&
            isFloat && !isBigEndian && !isNonInterleaved
        );

        if (!state->directCopy) {
            st = AudioConverterNew(&state->srcFormat, &dstFmt, &state->converter);
            if (st != noErr || !state->converter) {
                set_osstatus_err(err_buf, err_cap, "Falha ao inicializar conversor de áudio", st);
                goto cleanup;
            }
            if (state->srcFormat.mChannelsPerFrame == 1) {
                SInt32 channelMap[2] = { 0, 0 };
                AudioConverterSetProperty(
                    state->converter,
                    kAudioConverterChannelMap,
                    (UInt32)sizeof(channelMap),
                    channelMap
                );
            }
            state->convertOutFrames = LUME_MAX_CONVERT_FRAMES;
            state->convertOut = (float *)calloc((size_t)state->convertOutFrames * 2u, sizeof(float));
            if (!state->convertOut) {
                set_err(err_buf, err_cap, "Sem memória para buffer de conversão");
                goto cleanup;
            }
        }

        st = AudioDeviceCreateIOProcID(aggID, capture_io_proc, state, &ioProcID);
        if (st != noErr || !ioProcID) {
            set_osstatus_err(err_buf, err_cap, "Falha ao registrar IOProc de captura", st);
            goto cleanup;
        }

        st = AudioDeviceStart(aggID, ioProcID);
        if (st != noErr) {
            set_osstatus_err(err_buf, err_cap, "Falha ao iniciar captura de áudio", st);
            goto cleanup;
        }
        started = true;

        uint8_t chunk[LUME_CHUNK_BYTES];
        while (!atomic_load_explicit(&g_stop, memory_order_acquire)) {
            struct pollfd pfds[2] = {
                { .fd = wakePipe[0], .events = POLLIN, .revents = 0 },
                { .fd = STDOUT_FILENO, .events = 0, .revents = 0 }
            };
            int pr = poll(pfds, 2, 500);
            if (pr < 0 && errno != EINTR) break;
            if (pr > 0 && (pfds[1].revents & (POLLHUP | POLLERR | POLLNVAL))) break;

            if (pr > 0 && (pfds[0].revents & POLLIN)) {
                char drain[64];
                while (read(wakePipe[0], drain, sizeof(drain)) > 0) {}
            }

            while (!atomic_load_explicit(&g_stop, memory_order_acquire)) {
                size_t r = atomic_load_explicit(&state->read_pos, memory_order_relaxed);
                size_t w = atomic_load_explicit(&state->write_pos, memory_order_acquire);
                if (w - r < LUME_CHUNK_BYTES) break;

                size_t idx = r & LUME_RING_MASK;
                size_t first = LUME_RING_CAP - idx;
                if (first > LUME_CHUNK_BYTES) first = LUME_CHUNK_BYTES;
                memcpy(chunk, state->ring + idx, first);
                if (LUME_CHUNK_BYTES > first) {
                    memcpy(chunk + first, state->ring, LUME_CHUNK_BYTES - first);
                }
                atomic_store_explicit(&state->read_pos, r + LUME_CHUNK_BYTES, memory_order_release);

                if (!write_all_stdout(chunk, LUME_CHUNK_BYTES)) {
                    atomic_store_explicit(&g_stop, true, memory_order_release);
                    break;
                }
            }

            if (include_mode && pr == 0 && !any_pid_alive(watchedPids)) {
                break;
            }
        }

        rc = 0;
    }

cleanup:
    g_signal_fd = -1;
    if (started && aggID != kAudioObjectUnknown && ioProcID) {
        AudioDeviceStop(aggID, ioProcID);
    }
    if (ioProcID && aggID != kAudioObjectUnknown) {
        AudioDeviceDestroyIOProcID(aggID, ioProcID);
    }
    if (aggID != kAudioObjectUnknown) {
        AudioHardwareDestroyAggregateDevice(aggID);
    }
    if (tapID != kAudioObjectUnknown) {
        AudioHardwareDestroyProcessTap(tapID);
    }
    if (state) {
        if (state->converter) AudioConverterDispose(state->converter);
        free(state->convertOut);
        free(state);
    }
    if (wakePipe[0] >= 0) close(wakePipe[0]);
    if (wakePipe[1] >= 0) close(wakePipe[1]);
    return rc;
}
