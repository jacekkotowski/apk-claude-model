// Copy of the `desktop` capability type definitions (runtime contract 0.2.99), as returned by
// describe_capabilities({capability:"desktop", types:true}). Kept for the integrator.
// Doc-comments for window/menu/tray/overlay sections are abridged; the fs / permissions / manifest /
// error-code sections that SGWorkspace depends on are verbatim.
//
// How the capability is wired:
//   1. declare_capabilities: capabilities: {desktop: {}}   (declare BEFORE publishing code that uses it)
//   2. in the page HTML:
//      <script type="application/json" id="claude-artifacts-manifest">{"permissions": ["full-access"]}</script>
//   3. in code: const desktop = await claude.use("desktop");  // null when signed out / unsupported view
//      Outside the installed desktop app it resolves an object holding only `install`; test `desktop?.fs`.
//      If desktop?.install.state() === "available" show a button calling desktop.install.request() (needs a click).
//   4. "full-access" unlocks fs, childProcess, pty, shell, os.info(). It can be allowed only on an artifact of the
//      person's own organization that no one outside it has written in. It asks in a dialog on the first call that
//      needs it (waits for the answer; rejects ENOTSUP while the window is hidden, e.g. during install), so make the
//      first fs call from a click, or check permissions.state("full-access") first. "Don't allow" is kept for every
//      version (calls reject EPERM): build the page to work without. An Allow lasts until a newer published
//      version loads, then asks again.
//   5. Once full access is granted nothing asks before delete/overwrite: show the change first and wait for a
//      button press in the page (confirm() opens nothing in an artifact). Prefer shell.trashItem to fs.rm.
//   6. Windows: os.platform() === "win32"; exec / spawn{shell:true} run in cmd.exe; no application menu bar.
//      Paths may start with "~/"; a relative path starts at the home folder.

interface ClaudeDesktop {
  install: ClaudeDesktop.Install;                 // the one member outside the app window
  permissions: ClaudeDesktop.Permissions;
  window: ClaudeDesktop.AppWindow;
  Menu: ClaudeDesktop.Menu;
  app: { dock: ClaudeDesktop.Dock };
  fs: ClaudeDesktop.Fs;                           // needs "full-access"
  childProcess: ClaudeDesktop.ChildProcesses;     // needs "full-access"
  pty: ClaudeDesktop.Pty;                         // needs "full-access"
  os: ClaudeDesktop.Os;                           // platform()/arch() need nothing; rest need "full-access"
  shell: ClaudeDesktop.Shell;                     // needs "full-access"
  screen: ClaudeDesktop.Screen;                   // needs "overlay"
  globalShortcut: ClaudeDesktop.GlobalShortcut;   // register needs "shortcuts"
  notification: ClaudeDesktop.Notifications;      // needs "notifications"
  tray: ClaudeDesktop.Tray;                       // set needs "menu-bar"
}

declare namespace ClaudeDesktop {
  interface Install {
    /** "available" (show the button), "installed", or "unavailable" (hide it). */
    state(): Promise<"available" | "installed" | "unavailable">;
    /** Call straight from a click/key press, else rejects EPERM. Settles "installed" | "cancelled" | "unavailable" | "failed". */
    request(): Promise<"installed" | "cancelled" | "unavailable" | "failed">;
  }

  /** <script type="application/json" id="claude-artifacts-manifest">{"permissions": [...]}</script>
   *  A permission not listed there is refused without asking (state "unavailable"). */
  interface Manifest { permissions?: Permission[]; }

  type Permission = "notifications" | "shortcuts" | "overlay" | "menu-bar" | "full-access";

  /** "granted" | "prompt" (not asked yet / allowed only on another version) | "denied" (offer permissions.manage()
   *  behind a button) | "unavailable" (not declared; turned off; full-access refused in this window; not known yet;
   *  or another organization is selected in the desktop app). */
  type PermissionState = "granted" | "prompt" | "denied" | "unavailable";

  /** Rejected calls: Error whose message starts "CODE: detail". */
  type ErrorCode =
    | "ENOENT" | "EINVAL"
    | "EPERM"    // person said no; full-access refused in this window; permission not declared; state not known yet
    | "EAGAIN"   // artifact already holds 32 shared slots (processes, terminals, shortcuts, menus, tray)
    | "ENOSYS"   // call turned off for this person / system
    | "ENOTSUP"  // window cannot do that now (e.g. asking while hidden)
    | "EBUSY" | "ECANCELED" | "ESRCH" | "EEXIST" | "EISDIR"
    | "EFBIG"    // a file over the read cap
    | (string & {});

  interface Permissions {
    state(name: Permission): Promise<PermissionState>;
    state(): Promise<Record<Permission, PermissionState>>;
    /** Asks now for listed permissions still at "prompt"; rejects ENOTSUP while the window is hidden. */
    request(names?: Permission[]): Promise<Record<Permission, PermissionState>>;
    /** Opens the app's Permissions dialog; needs a click just before, else EPERM. */
    manage(): Promise<void>;
  }

  interface DirEntry { name: string; isFile: boolean; isDirectory: boolean; isSymbolicLink: boolean; }
  interface Stats {
    size: number; mode: number; mtimeMs: number; ctimeMs: number; birthtimeMs: number;
    isFile: boolean; isDirectory: boolean; isSymbolicLink: boolean;
  }

  /** Needs "full-access". Named after Node's fs/promises but not the same shapes: stats and directory entries carry
   *  boolean flags, not methods, `readdir` always returns entries, and `exists` is extra.
   *  `rm` and `rmdir` delete for good, and `writeFile`, `rename` and `copyFile` replace an existing file with no
   *  warning (`exists` tells whether one is there). For the person's own files prefer Shell.trashItem to `rm`. */
  interface Fs {
    readFile(path: string, encoding: "utf8" | "base64"): Promise<string>;
    readFile(path: string): Promise<Uint8Array>;
    writeFile(path: string, data: string | Uint8Array, encoding?: "utf8" | "base64"): Promise<void>;
    appendFile(path: string, data: string | Uint8Array, encoding?: "utf8" | "base64"): Promise<void>;
    readdir(path: string): Promise<DirEntry[]>;
    stat(path: string): Promise<Stats>;
    lstat(path: string): Promise<Stats>;
    exists(path: string): Promise<boolean>;
    mkdir(path: string, options?: { recursive?: boolean }): Promise<void>;
    rm(path: string, options?: { recursive?: boolean; force?: boolean }): Promise<void>;
    rmdir(path: string): Promise<void>;
    rename(from: string, to: string): Promise<void>;
    copyFile(from: string, to: string): Promise<void>;
    realpath(path: string): Promise<string>;
  }

  interface ChildProcess {
    pid: Promise<number | null>;
    stdout: { on(event: "data", listener: (chunk: string) => void): void };
    stderr: { on(event: "data", listener: (chunk: string) => void): void };
    stdin: { write(data: string): Promise<unknown>; end(): Promise<unknown> };
    on(event: "exit" | "close", listener: (code: number | null, signal: string | null) => void): void;
    on(event: "error", listener: (error: Error) => void): void;
    kill(signal?: "SIGTERM" | "SIGKILL" | "SIGINT" | "SIGHUP"): Promise<unknown>;
  }
  /** Needs "full-access". Takes a shared slot while running. */
  interface ChildProcesses {
    exec(command: string, options?: { cwd?: string; env?: Record<string, string>; timeout?: number; input?: string }):
      Promise<{ stdout: string; stderr: string; code: number | null; signal: string | null; truncated: boolean }>;
    spawn(command: string, args?: string[], options?: { cwd?: string; env?: Record<string, string>; shell?: boolean }): ChildProcess;
  }

  interface PtyProcess {
    pid: Promise<number | null>;
    onData(listener: (data: string) => void): void;
    onExit(listener: (exit: { exitCode: number }) => void): void;
    onError(listener: (error: Error) => void): void;
    write(data: string): Promise<unknown>;
    resize(cols: number, rows: number): Promise<unknown>;
    kill(): Promise<unknown>;
  }
  interface Pty { spawn(file?: string, args?: string[], options?: { cols?: number; rows?: number; cwd?: string; env?: Record<string, string> }): PtyProcess; }

  interface OsInfo { platform: string; arch: string; release: string; hostname: string; homedir: string; tmpdir: string; username: string; cpus: number; totalmem: number; uptime: number; }
  interface Os {
    platform(): Promise<string>; arch(): Promise<string>;                       // no permission
    info(): Promise<OsInfo>; release(): Promise<string>; hostname(): Promise<string>; homedir(): Promise<string>;
    tmpdir(): Promise<string>; username(): Promise<string>; cpus(): Promise<number>; totalmem(): Promise<number>; uptime(): Promise<number>; // full-access
  }

  interface Shell {
    openPath(path: string): Promise<void>;          // documents only; programs reject EPERM; 1/sec else EBUSY
    showItemInFolder(path: string): Promise<void>;
    trashItem(path: string): Promise<void>;         // Recycle Bin on Windows; may reject (network drives)
  }

  // ---- window / menu / dock / tray / overlay / shortcuts / notifications (abridged) ----
  interface WindowOptions {
    titleBarStyle?: "default" | "hidden" | "hiddenInset"; trafficLightPosition?: { x: number; y: number }; dragHeight?: number;
    frame?: boolean; transparent?: boolean; alwaysOnTop?: boolean; vibrancy?: string; visualEffectState?: "followWindow" | "active" | "inactive";
    movable?: boolean; resizable?: boolean; minimizable?: boolean; maximizable?: boolean; fullscreenable?: boolean; hasShadow?: boolean;
    roundedCorners?: boolean; backgroundColor?: string; width?: number; height?: number; minWidth?: number; minHeight?: number; maxWidth?: number; maxHeight?: number;
  }
  // setOptions replaces earlier options; DIFFERENT options rebuild the window and reload the page - always pass the same ones.
  interface AppWindow {
    setOptions(options: WindowOptions): Promise<{ applied: "now" | "next_open"; reloading: boolean; options: WindowOptions }>;
    getOptions(): Promise<{ options: WindowOptions; applied: WindowOptions }>;
    place(placement: any): Promise<{ width: number; height: number }>;
    show(): Promise<void>; hide(): Promise<void>;
    getBounds(): Promise<{ x: number; y: number; width: number; height: number }>;
    setBounds(bounds: Partial<{ x: number; y: number; width: number; height: number }>): Promise<void>;
    print(): Promise<boolean>;
    setIgnoreMouseEvents(ignore: boolean, options?: { forward?: boolean }): Promise<void>;       // overlay
    setVisibleOnAllWorkspaces(visible: boolean, options?: { visibleOnFullScreen?: boolean }): Promise<void>; // overlay
  }
  interface MenuItem { label?: string; submenu?: MenuItem[]; role?: string; type?: "normal" | "separator" | "submenu" | "checkbox" | "radio"; accelerator?: string; checked?: boolean; enabled?: boolean; visible?: boolean; href?: string; click?: (item: { label?: string; checked?: boolean; role?: string; opened?: boolean }) => void; }
  interface Menu { setApplicationMenu(template: MenuItem[] | null): Promise<void>; popup(template: MenuItem[]): Promise<void>; }
  interface Dock {
    setIcon(pngDataUrl: string): Promise<{ written: boolean }>;   // square PNG data URL, 16-1024 px, < 256 KB, call at load
    setBadge(text: string): Promise<boolean>; setProgress(fraction: number): Promise<boolean>; setMenu(template: MenuItem[] | null): Promise<boolean>;
  }
  interface Screen { getCursorScreenPoint(): Promise<{ x: number; y: number }>; getAllDisplays(): Promise<any[]>; }
  interface GlobalShortcut { register(accelerator: string, callback: () => void): Promise<boolean>; unregister(accelerator: string): Promise<void>; unregisterAll(): Promise<void>; }
  interface Notifications { show(options: { body: string }): Promise<void>; }  // body <= 300 chars
  interface TrayOptions { icon?: string; iconIsTemplate?: boolean; title?: string; toolTip?: string; menu?: any[]; click?: () => void; }
  interface Tray { set(options: TrayOptions): Promise<boolean>; remove(): Promise<void>; }
}

interface ClaudeCapabilityMap { desktop: ClaudeDesktop; }
