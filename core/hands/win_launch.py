"""Detached browser launcher for PC Hands.

On Windows, visible Chrome/Edge is launched through out-of-process `explorer.exe` COM
(`IShellWindows` -> `IShellDispatch2.ShellExecute`) so it lives completely outside any
agent CLI Job Object (`agy.exe` / Codex / Claude Code) and never closes ("x's off") when
a worker exits. Falls back to `Popen` with `DEVNULL` stdio, `close_fds=True`, and
`CREATE_BREAKAWAY_FROM_JOB | CREATE_NEW_PROCESS_GROUP`.
"""
from __future__ import annotations

import os
import subprocess

from core import paths

CREATE_BREAKAWAY_FROM_JOB = 0x01000000

_EXPLORER_LAUNCH_PS = r'''
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class AssimilisExplorerLaunch {
    [ComImport, Guid("9BA05972-F6A8-11CF-A442-00A0C90A8F39")]
    private class ShellWindows {}

    [ComImport, Guid("85CB6900-4D95-11CF-960C-0080C7F4EE85"), InterfaceType(ComInterfaceType.InterfaceIsDual)]
    private interface IShellWindows {
        int Count { get; }
        [return: MarshalAs(UnmanagedType.IDispatch)] object Item(object index);
        [return: MarshalAs(UnmanagedType.IUnknown)] object _NewEnum();
        void Register([MarshalAs(UnmanagedType.IDispatch)] object pid, int hwnd, int swClass, out int plCookie);
        void RegisterPending(int lThreadId, ref object pvarloc, ref object pvarlocRoot, int swClass, out int plCookie);
        void Revoke(int lCookie);
        void OnNavigate(int lCookie, ref object pvarloc);
        void OnActivated(int lCookie, bool fActive);
        [return: MarshalAs(UnmanagedType.IDispatch)]
        object FindWindowSW(ref object pvarloc, ref object pvarlocRoot, int swClass, out int pHWND, int swfwOptions);
    }

    [ComImport, Guid("6D5140C1-7436-11CE-8034-00AA006009FA"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IServiceProvider {
        void QueryService(ref Guid guidService, ref Guid riid, [MarshalAs(UnmanagedType.Interface)] out object ppvObject);
    }

    [ComImport, Guid("000214E2-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellBrowser {
        void GetWindow(out IntPtr phwnd);
        void ContextSensitiveHelp(bool fEnterMode);
        void InsertMenusSB(IntPtr a, IntPtr b);
        void SetMenuSB(IntPtr a, IntPtr b, IntPtr c);
        void RemoveMenusSB(IntPtr a);
        void SetStatusTextSB([MarshalAs(UnmanagedType.LPWStr)] string s);
        void EnableModelessSB(bool f);
        void TranslateAcceleratorSB(IntPtr p, ushort w);
        void BrowseObject(IntPtr p, uint w);
        void GetViewStateStream(uint g, out IntPtr p);
        void GetControlWindow(uint i, out IntPtr p);
        void SendControlMsg(uint i, uint u, IntPtr w, IntPtr l, out IntPtr r);
        void QueryActiveShellView([MarshalAs(UnmanagedType.Interface)] out IShellView ppshv);
    }

    [ComImport, Guid("000214E3-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellView {
        void GetWindow(out IntPtr phwnd);
        void ContextSensitiveHelp(bool f);
        void TranslateAccelerator(IntPtr p);
        void EnableModeless(bool f);
        void UIActivate(uint u);
        void Refresh();
        void CreateViewWindow(IntPtr a, IntPtr b, IntPtr c, IntPtr d, out IntPtr e);
        void DestroyViewWindow();
        void GetCurrentInfo(IntPtr p);
        void AddPropertySheetPages(uint d, IntPtr p, IntPtr l);
        void SaveViewState();
        void SelectItem(IntPtr p, uint u);
        void GetItemObject(uint uItem, ref Guid riid, [MarshalAs(UnmanagedType.Interface)] out object ppv);
    }

    [ComImport, Guid("E7A1AF80-4D96-11CF-960C-0080C7F4EE85"), InterfaceType(ComInterfaceType.InterfaceIsDual)]
    private interface IShellFolderViewDual {
        object Application { [return: MarshalAs(UnmanagedType.IDispatch)] get; }
    }

    [ComImport, Guid("A4C6892C-3BA9-11D2-9DEA-00C04FB16162"), InterfaceType(ComInterfaceType.InterfaceIsDual)]
    private interface IShellDispatch2 {
        object Application { [return: MarshalAs(UnmanagedType.IDispatch)] get; }
        object Parent { [return: MarshalAs(UnmanagedType.IDispatch)] get; }
        object NameSpace(object vDir);
        object BrowseForFolder(int h, string t, int o, object r);
        object Windows();
        void Open(object d);
        void Explore(object d);
        void MinimizeAll();
        void UndoMinimizeALL();
        void FileRun();
        void CascadeWindows();
        void TileVertically();
        void TileHorizontally();
        void ShutdownWindows();
        void Suspend();
        void EjectPC();
        void SetTime();
        void TrayProperties();
        void Help();
        void FindFiles();
        void FindComputer();
        void RefreshMenu();
        void ControlPanelItem(string s);
        int IsRestricted(string g, string r);
        void ShellExecute(string File, object vArgs, object vDir, object vOperation, object vShow);
    }

    public static void Launch(string exe, string args, string workDir, int showCmd) {
        var sw = (IShellWindows)new ShellWindows();
        object empty = Type.Missing;
        int hwnd;
        // SWC_DESKTOP = 8, SWFO_NEEDDISPATCH = 1 -> executes inside explorer.exe out-of-process!
        object disp = sw.FindWindowSW(ref empty, ref empty, 8, out hwnd, 1);
        var sp = (IServiceProvider)disp;
        Guid sidTopLevel = new Guid("4C96BE40-915C-11CF-99D3-00AA004AE837");
        Guid iidShellBrowser = new Guid("000214E2-0000-0000-C000-000000000046");
        object browserObj;
        sp.QueryService(ref sidTopLevel, ref iidShellBrowser, out browserObj);
        IShellView view;
        ((IShellBrowser)browserObj).QueryActiveShellView(out view);
        Guid iidDispatch = new Guid("00020400-0000-0000-C000-000000000046");
        object bgObj;
        view.GetItemObject(0, ref iidDispatch, out bgObj);
        ((IShellDispatch2)((IShellFolderViewDual)bgObj).Application).ShellExecute(exe, args, workDir, "open", showCmd);
    }
}
"@
[AssimilisExplorerLaunch]::Launch($env:ASSIMILIS_L_EXE, $env:ASSIMILIS_L_ARGS, $env:ASSIMILIS_L_CWD, [int]$env:ASSIMILIS_L_SHOW)
'''


def win32_explorer_launch(exe: str, args_str: str = "", work_dir: str = "", show_cmd: int = 1) -> bool:
    """Launch a visible Windows GUI app via out-of-process `explorer.exe` COM (`IShellDispatch2.ShellExecute`)."""
    if os.name != "nt":
        return False
    env = {k: v for k, v in os.environ.items() if k.lower() not in ("http_proxy", "https_proxy", "all_proxy")}
    env.update(
        ASSIMILIS_L_EXE=str(exe),
        ASSIMILIS_L_ARGS=str(args_str or ""),
        ASSIMILIS_L_CWD=str(work_dir or str(paths.ROOT)),
        ASSIMILIS_L_SHOW=str(int(show_cmd)),
    )
    try:
        r = subprocess.run(
            ["powershell", "-NoProfile", "-WindowStyle", "Hidden", "-Command", _EXPLORER_LAUNCH_PS],
            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            text=True, env=env, timeout=12, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        return r.returncode == 0
    except Exception:  # noqa: BLE001
        return False


def spawn_detached_browser(argv: list[str], *, headless: bool, env: dict[str, str]) -> None:
    """Spawn Chrome/Edge detached from caller pipes and Windows Job Objects."""
    if os.name == "nt":
        if not headless:
            args_str = subprocess.list2cmdline(argv[1:])
            if win32_explorer_launch(argv[0], args_str, str(paths.ROOT), show_cmd=1):
                return
        si = subprocess.STARTUPINFO()  # type: ignore[attr-defined]
        si.dwFlags |= subprocess.STARTF_USESHOWWINDOW  # type: ignore[attr-defined]
        si.wShowWindow = 0 if headless else 1  # SW_HIDE vs SW_SHOWNORMAL
        new_group = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x00000200)
        base_kw: dict = {
            "stdin": subprocess.DEVNULL, "stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL,
            "close_fds": True, "env": env, "startupinfo": si,
        }
        for flags in (CREATE_BREAKAWAY_FROM_JOB | new_group, new_group):
            try:
                subprocess.Popen(argv, creationflags=flags, **base_kw)
                return
            except PermissionError:
                continue
        raise RuntimeError("Failed to launch browser process on Windows.")

    subprocess.Popen(
        argv, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        close_fds=True, start_new_session=True, env=env,
    )
