/** Compile-only Deno environment surface used by shared edge modules in Node tests. */
declare const Deno: { env: { get(name: string): string | undefined } };
