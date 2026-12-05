declare module "@babylonjs/havok" {
  export interface HavokModuleOptions {
    wasmBinary?: ArrayBuffer | Uint8Array;
    locateFile?: (path: string, prefix: string) => string;
    [key: string]: unknown;
  }
  const HavokPhysics: (options?: HavokModuleOptions) => Promise<unknown>;
  export default HavokPhysics;
}
