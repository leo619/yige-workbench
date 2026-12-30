// 只声明 worker 和测试用到的 Node 接口，免得为此引入 @types/node。
declare module 'node:child_process' {
  export function execFile(
    file: string, args: string[], options: { timeout: number; maxBuffer: number },
    done: (error: (Error & { code?: string | number; killed?: boolean }) | null, stdout: string) => void
  ): void
  export function execFileSync(file: string, args: string[]): unknown
}
declare module 'node:os' {
  export function tmpdir(): string
}
declare module 'node:fs' {
  /** Windows 没有 O_NOFOLLOW 和 O_NONBLOCK。 */
  export const constants: { X_OK: number; O_RDONLY: number; O_WRONLY: number; O_APPEND: number; O_CREAT: number; O_EXCL: number; O_NOFOLLOW?: number; O_NONBLOCK?: number }
  export function accessSync(path: string, mode: number): void
}
declare module 'node:fs/promises' {
  type Entry = { name: string; isDirectory(): boolean; isFile(): boolean }
  type Stats = { size: number; isDirectory(): boolean; isFile(): boolean }
  type FileHandle = {
    stat(): Promise<Stats>
    read(buffer: Uint8Array, offset: number, length: number): Promise<{ bytesRead: number }>
    appendFile(data: Uint8Array): Promise<void>
    close(): Promise<void>
  }
  export function open(path: string, flags: number): Promise<FileHandle>
  export function lstat(path: string): Promise<Stats>
  export function symlink(target: string, path: string): Promise<void>
  export function mkdir(path: string, options?: { recursive: true }): Promise<unknown>
  export function mkdtemp(prefix: string): Promise<string>
  export function readdir(path: string): Promise<string[]>
  export function readdir(path: string, options: { withFileTypes: true }): Promise<Entry[]>
  export function readFile(path: string, encoding: 'utf8'): Promise<string>
  export function writeFile(path: string, data: string | Uint8Array): Promise<void>
  export function rm(path: string, options: { recursive: true; force: true }): Promise<void>
}
declare module 'node:path' {
  export function join(...parts: string[]): string
}
type Bytes = { toString(encoding: 'base64' | 'latin1' | 'utf8'): string; subarray(start: number, end?: number): Bytes } & Uint8Array
declare const Buffer: { from(data: string, encoding?: 'base64' | 'latin1'): Bytes; alloc(size: number): Bytes }
declare const process: { env: Record<string, string | undefined> }
/** 测试用来找源文件，Node 20.11 起有。 */
interface ImportMeta { readonly dirname: string }
