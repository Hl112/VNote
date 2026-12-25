// VNote per-application audio capture helper (Windows 10 2004+ / Windows 11).
// Captures the audio rendered by one process tree through WASAPI process loopback
// (ActivateAudioInterfaceAsync + VAD\Process_Loopback) and writes raw 16 kHz mono
// signed 16-bit PCM to stdout.
//
// Build (C# 5 / .NET Framework 4.x, no external references):
//   C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /nologo /optimize+ /target:exe /platform:x64 ^
//     /out:resources\win-audio\vnote-app-audio.exe resources\win-audio\AppLoopbackCapture.cs

using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

namespace VNoteAudio
{
    [StructLayout(LayoutKind.Sequential)]
    internal struct WAVEFORMATEX
    {
        public ushort wFormatTag;
        public ushort nChannels;
        public uint nSamplesPerSec;
        public uint nAvgBytesPerSec;
        public ushort nBlockAlign;
        public ushort wBitsPerSample;
        public ushort cbSize;
    }

    [StructLayout(LayoutKind.Sequential)]
    internal struct ProcessLoopbackParams
    {
        public uint TargetProcessId;
        public int ProcessLoopbackMode;
    }

    [StructLayout(LayoutKind.Sequential)]
    internal struct AudioClientActivationParams
    {
        public int ActivationType;
        public ProcessLoopbackParams ProcessLoopbackParams;
    }

    [ComImport, Guid("1CB9AD4C-DBFA-4C32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IAudioClient
    {
        [PreserveSig] int Initialize(int ShareMode, uint StreamFlags, long hnsBufferDuration, long hnsPeriodicity, IntPtr pFormat, IntPtr AudioSessionGuid);
        [PreserveSig] int GetBufferSize(out uint pNumBufferFrames);
        [PreserveSig] int GetStreamLatency(out long phnsLatency);
        [PreserveSig] int GetCurrentPadding(out uint pNumPaddingFrames);
        [PreserveSig] int IsFormatSupported(int ShareMode, IntPtr pFormat, out IntPtr ppClosestMatch);
        [PreserveSig] int GetMixFormat(out IntPtr ppDeviceFormat);
        [PreserveSig] int GetDevicePeriod(out long phnsDefaultDevicePeriod, out long phnsMinimumDevicePeriod);
        [PreserveSig] int Start();
        [PreserveSig] int Stop();
        [PreserveSig] int Reset();
        [PreserveSig] int SetEventHandle(IntPtr eventHandle);
        [PreserveSig] int GetService(ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object ppv);
    }

    [ComImport, Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IAudioCaptureClient
    {
        [PreserveSig] int GetBuffer(out IntPtr ppData, out uint pNumFramesToRead, out uint pdwFlags, out long pu64DevicePosition, out long pu64QPCPosition);
        [PreserveSig] int ReleaseBuffer(uint NumFramesRead);
        [PreserveSig] int GetNextPacketSize(out uint pNumFramesInNextPacket);
    }

    [ComImport, Guid("72A22D78-CDE4-431D-B8CC-843A71199B6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IActivateAudioInterfaceAsyncOperation
    {
        [PreserveSig] int GetActivateResult(out int activateResult, [MarshalAs(UnmanagedType.IUnknown)] out object activatedInterface);
    }

    [ComImport, Guid("41DD4B21-212D-479C-9A28-DB97EF73C57D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IActivateAudioInterfaceCompletionHandler
    {
        [PreserveSig] int ActivateCompleted(IActivateAudioInterfaceAsyncOperation activateOperation);
    }

    /// <summary>
    /// Raw COM object implementing IActivateAudioInterfaceCompletionHandler with a hand-built vtable.
    /// A managed CCW is rejected by ActivateAudioInterfaceAsync with E_ILLEGAL_METHOD_CALL; this
    /// unmanaged object has no apartment affinity and is called back on the MTA thread.
    /// </summary>
    internal sealed class ActivationHandler
    {
        private static readonly Guid IidUnknown = new Guid("00000000-0000-0000-C000-000000000046");
        private static readonly Guid IidHandler = new Guid("41DD4B21-212D-479C-9A28-DB97EF73C57D");
        private static readonly Guid IidIMarshal = new Guid("00000003-0000-0000-C000-000000000046");
        private static readonly Guid IidAgileObject = new Guid("94EA2B94-E9CC-49E0-C0FF-EE64CA8F5B90");

        [UnmanagedFunctionPointer(CallingConvention.StdCall)]
        private delegate int QueryInterfaceFn(IntPtr self, ref Guid riid, out IntPtr ppv);
        [UnmanagedFunctionPointer(CallingConvention.StdCall)]
        private delegate uint AddRefFn(IntPtr self);
        [UnmanagedFunctionPointer(CallingConvention.StdCall)]
        private delegate uint ReleaseFn(IntPtr self);
        [UnmanagedFunctionPointer(CallingConvention.StdCall)]
        private delegate int ActivateCompletedFn(IntPtr self, IntPtr operation);

        private static readonly QueryInterfaceFn QueryInterfaceDelegate = QueryInterface;
        private static readonly AddRefFn AddRefDelegate = AddRef;
        private static readonly ReleaseFn ReleaseDelegate = Release;
        private static readonly ActivateCompletedFn ActivateCompletedDelegate = OnActivateCompleted;
        private static IntPtr _vtable;
        private static ActivationHandler _current;

        private IntPtr _object;
        private IntPtr _ftm;
        public readonly ManualResetEventSlim Done = new ManualResetEventSlim(false);
        public int HResult = -1;
        public object Client;

        public ActivationHandler()
        {
            if (_vtable == IntPtr.Zero)
            {
                _vtable = Marshal.AllocHGlobal(IntPtr.Size * 4);
                Marshal.WriteIntPtr(_vtable, 0, Marshal.GetFunctionPointerForDelegate(QueryInterfaceDelegate));
                Marshal.WriteIntPtr(_vtable, IntPtr.Size, Marshal.GetFunctionPointerForDelegate(AddRefDelegate));
                Marshal.WriteIntPtr(_vtable, IntPtr.Size * 2, Marshal.GetFunctionPointerForDelegate(ReleaseDelegate));
                Marshal.WriteIntPtr(_vtable, IntPtr.Size * 3, Marshal.GetFunctionPointerForDelegate(ActivateCompletedDelegate));
            }
            _object = Marshal.AllocHGlobal(IntPtr.Size);
            Marshal.WriteIntPtr(_object, _vtable);
            _current = this;
        }

        public IntPtr Pointer
        {
            get { return _object; }
        }

        public void Dispose()
        {
            if (_object != IntPtr.Zero)
            {
                Marshal.FreeHGlobal(_object);
                _object = IntPtr.Zero;
            }
            if (_current == this) _current = null;
        }

        private static int QueryInterface(IntPtr self, ref Guid riid, out IntPtr ppv)
        {
            if (riid == IidUnknown || riid == IidHandler || riid == IidAgileObject)
            {
                ppv = self;
                return 0;
            }
            // ActivateAudioInterfaceAsync requires a free-threaded (agile) completion handler.
            // Hand out the standard free-threaded marshaler for IMarshal, like WRL's FtmBase does.
            if (riid == IidIMarshal)
            {
                ActivationHandler handler = _current;
                if (handler != null)
                {
                    if (handler._ftm == IntPtr.Zero)
                    {
                        IntPtr ftm;
                        int hr = Native.CoCreateFreeThreadedMarshaler(self, out ftm);
                        if (hr != 0 || ftm == IntPtr.Zero)
                        {
                            ppv = IntPtr.Zero;
                            return hr != 0 ? hr : unchecked((int)0x80004005);
                        }
                        handler._ftm = ftm;
                    }
                    ppv = handler._ftm;
                    return 0;
                }
            }
            ppv = IntPtr.Zero;
            return unchecked((int)0x80004002); // E_NOINTERFACE
        }

        private static uint AddRef(IntPtr self) { return 1; }
        private static uint Release(IntPtr self) { return 1; }

        private static int OnActivateCompleted(IntPtr self, IntPtr operation)
        {
            ActivationHandler handler = _current;
            if (handler == null) return 0;
            try
            {
                if (operation != IntPtr.Zero)
                {
                    IActivateAudioInterfaceAsyncOperation op =
                        (IActivateAudioInterfaceAsyncOperation)Marshal.GetObjectForIUnknown(operation);
                    try
                    {
                        int hr;
                        object iface;
                        int r = op.GetActivateResult(out hr, out iface);
                        handler.HResult = r != 0 ? r : hr;
                        handler.Client = iface;
                    }
                    finally
                    {
                        Marshal.ReleaseComObject(op);
                    }
                }
            }
            catch (Exception ex)
            {
                handler.HResult = ex.HResult;
            }
            handler.Done.Set();
            return 0;
        }
    }

    internal static class Native
    {
        [DllImport("ole32.dll")]
        public static extern int CoInitializeEx(IntPtr pvReserved, uint dwCoInit);

        [DllImport("ole32.dll")]
        public static extern int CoCreateFreeThreadedMarshaler(IntPtr punkOuter, out IntPtr ppunkMarshal);

        [DllImport("Mmdevapi.dll", ExactSpelling = true, CharSet = CharSet.Unicode)]
        public static extern int ActivateAudioInterfaceAsync(
            [MarshalAs(UnmanagedType.LPWStr)] string deviceInterfacePath,
            ref Guid riid,
            IntPtr activationParams,
            IntPtr completionHandler,
            out IActivateAudioInterfaceAsyncOperation activationOperation);
    }

    internal static class Program
    {
        private const int AudclntSharemodeShared = 0;
        private const uint AudclntStreamflagsLoopback = 0x00020000;
        private const uint AudclntStreamflagsAutoconvertPcm = 0x80000000;
        private const uint AudclntStreamflagsSrcDefaultQuality = 0x08000000;
        private const uint AudclntBufferflagsSilent = 0x2;

        [MTAThread]
        private static int Main(string[] args)
        {
            // ActivateAudioInterfaceAsync must be called from an MTA thread.
            int coHr = Native.CoInitializeEx(IntPtr.Zero, 0); // COINIT_MULTITHREADED
            if (Array.IndexOf(args, "--debug") >= 0)
            {
                Console.Error.WriteLine("apartment=" + Thread.CurrentThread.GetApartmentState() + " coinit=0x" + coHr.ToString("X8"));
            }
            uint pid = 0;
            for (int i = 0; i < args.Length - 1; i++)
            {
                if (args[i] == "--pid")
                {
                    uint.TryParse(args[i + 1], out pid);
                }
            }
            if (pid == 0)
            {
                Console.Error.WriteLine("usage: vnote-app-audio --pid <pid>");
                return 2;
            }
            try
            {
                Run(pid);
                return 0;
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine(ex.Message + (ex.InnerException != null ? " | " + ex.InnerException.Message : ""));
                return 1;
            }
        }

        private static IAudioClient Activate(uint pid)
        {
            int paramsSize = Marshal.SizeOf(typeof(AudioClientActivationParams));
            IntPtr pParams = Marshal.AllocHGlobal(paramsSize);
            AudioClientActivationParams p = new AudioClientActivationParams();
            p.ActivationType = 1; // AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK
            p.ProcessLoopbackParams.TargetProcessId = pid;
            p.ProcessLoopbackParams.ProcessLoopbackMode = 0; // INCLUDE_TARGET_PROCESS_TREE
            Marshal.StructureToPtr(p, pParams, false);

            bool x64 = IntPtr.Size == 8;
            int pvSize = x64 ? 24 : 16;
            IntPtr pv = Marshal.AllocHGlobal(pvSize);
            for (int i = 0; i < pvSize; i++) Marshal.WriteByte(pv, i, 0);
            Marshal.WriteInt16(pv, 0, 65); // VT_BLOB
            Marshal.WriteInt32(pv, 8, paramsSize);
            Marshal.WriteIntPtr(pv, x64 ? 16 : 12, pParams);

            try
            {
                Guid iid = typeof(IAudioClient).GUID;
                ActivationHandler handler = new ActivationHandler();
                try
                {
                    IActivateAudioInterfaceAsyncOperation op;
                    int hr = Native.ActivateAudioInterfaceAsync("VAD\\Process_Loopback", ref iid, pv, handler.Pointer, out op);
                    if (hr != 0 || op == null)
                    {
                        throw new COMException("ActivateAudioInterfaceAsync failed (0x" + hr.ToString("X8") + ")", hr);
                    }
                    if (!handler.Done.Wait(15000))
                    {
                        throw new TimeoutException("ActivateAudioInterfaceAsync timed out");
                    }
                    if (handler.HResult != 0 || handler.Client == null)
                    {
                        throw new COMException("Process loopback activation failed (0x" + handler.HResult.ToString("X8") + ")", handler.HResult);
                    }
                    return (IAudioClient)handler.Client;
                }
                finally
                {
                    handler.Dispose();
                }
            }
            finally
            {
                Marshal.FreeHGlobal(pv);
                Marshal.FreeHGlobal(pParams);
            }
        }

        private static void Run(uint pid)
        {
            IAudioClient client = Activate(pid);
            WAVEFORMATEX fmt = new WAVEFORMATEX();
            fmt.wFormatTag = 1; // PCM
            fmt.nChannels = 1;
            fmt.nSamplesPerSec = 16000;
            fmt.wBitsPerSample = 16;
            fmt.nBlockAlign = 2;
            fmt.nAvgBytesPerSec = 32000;
            fmt.cbSize = 0;

            IntPtr pFmt = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(WAVEFORMATEX)));
            Marshal.StructureToPtr(fmt, pFmt, false);
            int hr;
            try
            {
                hr = client.Initialize(
                    AudclntSharemodeShared,
                    AudclntStreamflagsLoopback | AudclntStreamflagsAutoconvertPcm | AudclntStreamflagsSrcDefaultQuality,
                    1000000, // 100 ms buffer
                    0,
                    pFmt,
                    IntPtr.Zero);
            }
            finally
            {
                Marshal.FreeHGlobal(pFmt);
            }
            if (hr != 0)
            {
                throw new COMException("IAudioClient.Initialize failed (0x" + hr.ToString("X8") + ")", hr);
            }

            Guid capIid = typeof(IAudioCaptureClient).GUID;
            object capObj;
            hr = client.GetService(ref capIid, out capObj);
            if (hr != 0 || capObj == null)
            {
                throw new COMException("GetService(IAudioCaptureClient) failed (0x" + hr.ToString("X8") + ")", hr);
            }
            IAudioCaptureClient cap = (IAudioCaptureClient)capObj;
            hr = client.Start();
            if (hr != 0)
            {
                throw new COMException("IAudioClient.Start failed (0x" + hr.ToString("X8") + ")", hr);
            }

            Stream stdout = Console.OpenStandardOutput();
            byte[] frameBuf = new byte[16384];
            byte[] silenceBuf = new byte[16384];
            try
            {
                while (true)
                {
                    uint next;
                    int r = cap.GetNextPacketSize(out next);
                    if (r != 0) break;
                    if (next == 0)
                    {
                        Thread.Sleep(8);
                        continue;
                    }
                    while (next > 0)
                    {
                        IntPtr data;
                        uint frames;
                        uint flags;
                        long devPos, qpcPos;
                        r = cap.GetBuffer(out data, out frames, out flags, out devPos, out qpcPos);
                        if (r != 0) break;
                        int bytes = checked((int)frames * 2);
                        if (bytes > 0)
                        {
                            if (frameBuf.Length < bytes)
                            {
                                frameBuf = new byte[bytes];
                                silenceBuf = new byte[bytes];
                            }
                            if ((flags & AudclntBufferflagsSilent) != 0 || data == IntPtr.Zero)
                            {
                                stdout.Write(silenceBuf, 0, bytes);
                            }
                            else
                            {
                                Marshal.Copy(data, frameBuf, 0, bytes);
                                stdout.Write(frameBuf, 0, bytes);
                            }
                            stdout.Flush();
                        }
                        cap.ReleaseBuffer(frames);
                        r = cap.GetNextPacketSize(out next);
                        if (r != 0) next = 0;
                    }
                }
            }
            catch (IOException)
            {
                // Parent closed the pipe (session stopped) - exit quietly.
            }
            finally
            {
                try { client.Stop(); } catch { }
            }
        }
    }
}
