using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Threading;

namespace WasapiCapture;

internal static class Program
{
    private const int TargetSampleRate = 16000;
    private const int eRender = 0;
    private const int eMultimedia = 1;
    private const uint DEVICE_STATE_ACTIVE = 0x00000001;
    private const uint CLSCTX_ALL = 23;
    private const int AUDCLNT_SHAREMODE_SHARED = 0;
    private const uint AUDCLNT_STREAMFLAGS_LOOPBACK = 0x00020000;
    private const uint AUDCLNT_BUFFERFLAGS_SILENT = 0x00000002;
    private const int STGM_READ = 0;

    private static readonly Guid IID_IAudioClient = new("1CB9AD4C-DBFA-4C32-B178-C2F568A703B2");
    private static readonly Guid IID_IAudioCaptureClient = new("C8ADBD64-E71E-48A0-A4DE-185C395CD317");
    private static readonly Guid KSDATAFORMAT_SUBTYPE_PCM = new("00000001-0000-0010-8000-00aa00389b71");
    private static readonly Guid KSDATAFORMAT_SUBTYPE_IEEE_FLOAT = new("00000003-0000-0010-8000-00aa00389b71");

    private static PROPERTYKEY PKEY_Device_FriendlyName => new()
    {
        fmtid = new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"),
        pid = 14
    };

    [STAThread]
    private static int Main(string[] args)
    {
        Console.OutputEncoding = Encoding.UTF8;
        bool listOnly = false;
        string? requestedDevice = null;

        for (int i = 0; i < args.Length; i++)
        {
            if (args[i] == "--list")
            {
                listOnly = true;
            }
            else if (args[i] == "--device" && i + 1 < args.Length)
            {
                requestedDevice = args[++i];
            }
        }

        try
        {
            var enumerator = (IMMDeviceEnumerator)new MMDeviceEnumeratorComObject();
            if (listOnly)
            {
                var devices = ListRenderDevices(enumerator);
                Console.WriteLine(JsonSerializer.Serialize(devices));
                return 0;
            }

            return CaptureLoop(enumerator, requestedDevice);
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"[WASAPI] Error fatal: {ex.Message}");
            return 1;
        }
    }

    private sealed record AudioDeviceInfo(string id, string name, bool isDefault);

    private static List<AudioDeviceInfo> ListRenderDevices(IMMDeviceEnumerator enumerator)
    {
        string? defaultId = null;
        try
        {
            enumerator.GetDefaultAudioEndpoint(eRender, eMultimedia, out var defDev);
            defDev.GetId(out defaultId);
        }
        catch { }

        var result = new List<AudioDeviceInfo>();
        enumerator.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE, out var collection);
        collection.GetCount(out uint count);

        for (uint i = 0; i < count; i++)
        {
            collection.Item(i, out var dev);
            dev.GetId(out var id);
            string name = GetDeviceFriendlyName(dev) ?? id;
            result.Add(new AudioDeviceInfo(id, name, string.Equals(id, defaultId, StringComparison.OrdinalIgnoreCase)));
        }
        return result;
    }

    private static IMMDevice ResolveRenderDevice(IMMDeviceEnumerator enumerator, string? requested)
    {
        if (string.IsNullOrWhiteSpace(requested))
        {
            enumerator.GetDefaultAudioEndpoint(eRender, eMultimedia, out var defDev);
            return defDev;
        }

        try
        {
            enumerator.GetDevice(requested, out var exactDev);
            return exactDev;
        }
        catch { }

        enumerator.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE, out var collection);
        collection.GetCount(out uint count);
        for (uint i = 0; i < count; i++)
        {
            collection.Item(i, out var dev);
            dev.GetId(out var id);
            string name = GetDeviceFriendlyName(dev) ?? string.Empty;
            if (string.Equals(id, requested, StringComparison.OrdinalIgnoreCase) ||
                name.Contains(requested, StringComparison.OrdinalIgnoreCase))
            {
                return dev;
            }
        }

        Console.Error.WriteLine($"[WASAPI] Dispositivo '{requested}' no encontrado; usando predeterminado de Windows.");
        enumerator.GetDefaultAudioEndpoint(eRender, eMultimedia, out var fallbackDev);
        return fallbackDev;
    }

    private static string? GetDeviceFriendlyName(IMMDevice device)
    {
        try
        {
            device.OpenPropertyStore(STGM_READ, out var props);
            var key = PKEY_Device_FriendlyName;
            props.GetValue(ref key, out var pv);
            try
            {
                if (pv.vt == 31 && pv.val1 != IntPtr.Zero) // VT_LPWSTR
                {
                    return Marshal.PtrToStringUni(pv.val1);
                }
            }
            finally
            {
                _ = PropVariantClear(ref pv);
            }
        }
        catch { }
        return null;
    }

    private static int CaptureLoop(IMMDeviceEnumerator enumerator, string? requestedDevice)
    {
        var device = ResolveRenderDevice(enumerator, requestedDevice);
        string deviceName = GetDeviceFriendlyName(device) ?? "Dispositivo predeterminado";

        Guid iidAudioClient = IID_IAudioClient;
        device.Activate(ref iidAudioClient, CLSCTX_ALL, IntPtr.Zero, out var audioClientObj);
        var audioClient = (IAudioClient)audioClientObj;

        audioClient.GetMixFormat(out IntPtr mixFormatPtr);
        ushort formatTag;
        ushort channels;
        int sampleRate;
        ushort blockAlign;
        ushort bitsPerSample;
        bool isFloat;

        try
        {
            formatTag = (ushort)Marshal.ReadInt16(mixFormatPtr, 0);
            channels = (ushort)Marshal.ReadInt16(mixFormatPtr, 2);
            sampleRate = Marshal.ReadInt32(mixFormatPtr, 4);
            blockAlign = (ushort)Marshal.ReadInt16(mixFormatPtr, 12);
            bitsPerSample = (ushort)Marshal.ReadInt16(mixFormatPtr, 14);

            if (formatTag == 3)
            {
                isFloat = true;
            }
            else if (formatTag == 1)
            {
                isFloat = false;
            }
            else if (formatTag == 0xFFFE)
            {
                byte[] guidBytes = new byte[16];
                Marshal.Copy(IntPtr.Add(mixFormatPtr, 24), guidBytes, 0, 16);
                Guid subFormat = new(guidBytes);
                isFloat = subFormat == KSDATAFORMAT_SUBTYPE_IEEE_FLOAT;
                if (!isFloat && subFormat != KSDATAFORMAT_SUBTYPE_PCM)
                {
                    throw new NotSupportedException($"Subformato de audio no soportado: {subFormat}");
                }
            }
            else
            {
                throw new NotSupportedException($"Formato de audio no soportado: tag={formatTag}");
            }

            long bufferDuration100Ns = 10_000_000; // 1 segundo
            audioClient.Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                AUDCLNT_STREAMFLAGS_LOOPBACK,
                bufferDuration100Ns,
                0,
                mixFormatPtr,
                IntPtr.Zero);
        }
        finally
        {
            Marshal.FreeCoTaskMem(mixFormatPtr);
        }

        Guid iidCaptureClient = IID_IAudioCaptureClient;
        audioClient.GetService(ref iidCaptureClient, out var captureObj);
        var captureClient = (IAudioCaptureClient)captureObj;

        Console.Error.WriteLine($"[WASAPI] Capturando loopback: \"{deviceName}\" ({sampleRate} Hz, {channels}ch, {(isFloat ? "float32" : $"pcm{bitsPerSample}")})");

        using var stdout = Console.OpenStandardOutput();
        var inputQueue = new List<float>(4096);
        double resamplePos = 0.0;
        double resampleStep = (double)sampleRate / TargetSampleRate;
        var sw = Stopwatch.StartNew();
        long emittedSamples = 0;

        byte[] outBytes = new byte[8192];
        byte[] silenceBytes = new byte[3200]; // 100 ms silencio

        audioClient.Start();

        try
        {
            while (true)
            {
                captureClient.GetNextPacketSize(out uint packetFrames);
                bool gotAudio = false;

                while (packetFrames > 0)
                {
                    captureClient.GetBuffer(out IntPtr dataPtr, out uint numFrames, out uint flags, out _, out _);
                    try
                    {
                        if (numFrames > 0)
                        {
                            gotAudio = true;
                            bool isSilent = (flags & AUDCLNT_BUFFERFLAGS_SILENT) != 0;
                            if (isSilent)
                            {
                                for (int f = 0; f < numFrames; f++) inputQueue.Add(0f);
                            }
                            else
                            {
                                int totalBytes = checked((int)numFrames * blockAlign);
                                byte[] raw = new byte[totalBytes];
                                Marshal.Copy(dataPtr, raw, 0, totalBytes);
                                AppendMonoSamples(raw, (int)numFrames, channels, blockAlign, bitsPerSample, isFloat, inputQueue);
                            }
                        }
                    }
                    finally
                    {
                        captureClient.ReleaseBuffer(numFrames);
                    }

                    captureClient.GetNextPacketSize(out packetFrames);
                }

                if (gotAudio && inputQueue.Count >= 2)
                {
                    int outOffset = 0;
                    while (resamplePos + 1.0 < inputQueue.Count)
                    {
                        int idx = (int)resamplePos;
                        double frac = resamplePos - idx;
                        float s = (float)(inputQueue[idx] * (1.0 - frac) + inputQueue[idx + 1] * frac);
                        int pcm = (int)Math.Round(Math.Clamp(s, -1.0f, 1.0f) * 32767.0f);
                        short sample16 = (short)Math.Clamp(pcm, short.MinValue, short.MaxValue);

                        if (outOffset + 2 > outBytes.Length)
                        {
                            stdout.Write(outBytes, 0, outOffset);
                            emittedSamples += outOffset / 2;
                            outOffset = 0;
                        }
                        outBytes[outOffset++] = (byte)(sample16 & 0xFF);
                        outBytes[outOffset++] = (byte)((sample16 >> 8) & 0xFF);
                        resamplePos += resampleStep;
                    }

                    int consumed = Math.Min(inputQueue.Count, (int)resamplePos);
                    if (consumed > 0)
                    {
                        inputQueue.RemoveRange(0, consumed);
                        resamplePos -= consumed;
                    }

                    if (outOffset > 0)
                    {
                        stdout.Write(outBytes, 0, outOffset);
                        stdout.Flush();
                        emittedSamples += outOffset / 2;
                    }
                }
                else
                {
                    // Rellenar silencio continuo cuando Windows no reproduce audio, para que Gemini detecte fin de turno
                    long expectedSamples = (long)(sw.Elapsed.TotalSeconds * TargetSampleRate);
                    long gap = expectedSamples - emittedSamples;
                    if (gap >= 640) // >= 40 ms
                    {
                        long toWriteSamples = Math.Min(gap, 1600);
                        int bytesToWrite = (int)toWriteSamples * 2;
                        stdout.Write(silenceBytes, 0, Math.Min(bytesToWrite, silenceBytes.Length));
                        stdout.Flush();
                        emittedSamples += Math.Min(bytesToWrite, silenceBytes.Length) / 2;
                    }
                }

                Thread.Sleep(20);
            }
        }
        catch (IOException)
        {
            return 0;
        }
        catch (ObjectDisposedException)
        {
            return 0;
        }
        finally
        {
            try { audioClient.Stop(); } catch { }
        }
    }

    private static void AppendMonoSamples(
        byte[] raw,
        int frames,
        int channels,
        int blockAlign,
        int bitsPerSample,
        bool isFloat,
        List<float> dest)
    {
        int bytesPerSample = Math.Max(1, bitsPerSample / 8);
        for (int f = 0; f < frames; f++)
        {
            int frameOffset = f * blockAlign;
            float sum = 0f;
            for (int ch = 0; ch < channels; ch++)
            {
                int off = frameOffset + ch * bytesPerSample;
                float sample = 0f;
                if (isFloat && bitsPerSample == 32)
                {
                    sample = BitConverter.ToSingle(raw, off);
                }
                else if (!isFloat && bitsPerSample == 16)
                {
                    sample = BitConverter.ToInt16(raw, off) / 32768f;
                }
                else if (!isFloat && bitsPerSample == 32)
                {
                    sample = BitConverter.ToInt32(raw, off) / 2147483648f;
                }
                sum += sample;
            }
            dest.Add(sum / channels);
        }
    }

    [DllImport("ole32.dll")]
    private static extern int PropVariantClear(ref PROPVARIANT pvar);

    [StructLayout(LayoutKind.Sequential)]
    private struct PROPERTYKEY
    {
        public Guid fmtid;
        public uint pid;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PROPVARIANT
    {
        public ushort vt;
        public ushort wReserved1;
        public ushort wReserved2;
        public ushort wReserved3;
        public IntPtr val1;
        public IntPtr val2;
    }

    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    private class MMDeviceEnumeratorComObject { }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDeviceEnumerator
    {
        void EnumAudioEndpoints(int dataFlow, uint dwStateMask, out IMMDeviceCollection ppDevices);
        void GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppEndpoint);
        void GetDevice([MarshalAs(UnmanagedType.LPWStr)] string pwstrId, out IMMDevice ppDevice);
        void RegisterEndpointNotificationCallback(IntPtr pClient);
        void UnregisterEndpointNotificationCallback(IntPtr pClient);
    }

    [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDeviceCollection
    {
        void GetCount(out uint pcDevices);
        void Item(uint nDevice, out IMMDevice ppDevice);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDevice
    {
        void Activate(ref Guid iid, uint dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
        void OpenPropertyStore(int stgmAccess, out IPropertyStore ppProperties);
        void GetId([MarshalAs(UnmanagedType.LPWStr)] out string ppstrId);
        void GetState(out uint pdwState);
    }

    [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IPropertyStore
    {
        void GetCount(out uint cProps);
        void GetAt(uint iProp, out PROPERTYKEY pkey);
        void GetValue(ref PROPERTYKEY key, out PROPVARIANT pv);
        void SetValue(ref PROPERTYKEY key, ref PROPVARIANT propvar);
        void Commit();
    }

    [ComImport, Guid("1CB9AD4C-DBFA-4C32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioClient
    {
        void Initialize(int shareMode, uint streamFlags, long hnsBufferDuration, long hnsPeriodicity, IntPtr pFormat, IntPtr audioSessionGuid);
        void GetBufferSize(out uint pNumBufferFrames);
        void GetStreamLatency(out long phnsLatency);
        void GetCurrentPadding(out uint pNumPaddingFrames);
        void IsFormatSupported(int shareMode, IntPtr pFormat, out IntPtr ppClosestMatch);
        void GetMixFormat(out IntPtr ppDeviceFormat);
        void GetDevicePeriod(out long phnsDefaultDevicePeriod, out long phnsMinimumDevicePeriod);
        void Start();
        void Stop();
        void Reset();
        void SetEventHandle(IntPtr eventHandle);
        void GetService(ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object ppv);
    }

    [ComImport, Guid("C8ADBD64-E71E-48A0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioCaptureClient
    {
        void GetBuffer(out IntPtr ppData, out uint pNumFramesToRead, out uint pdwFlags, out ulong pu64DevicePosition, out ulong pu64QPCPosition);
        void ReleaseBuffer(uint numFramesRead);
        void GetNextPacketSize(out uint pNumFramesInNextPacket);
    }
}
