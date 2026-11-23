process.env.B5_KERNEL_BACKEND = "rust";
process.env.B5_BIND_HOST ??= "127.0.0.1";
await import("./index");

export {};
