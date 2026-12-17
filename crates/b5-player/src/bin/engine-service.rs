//! The match engine as a service process for the Node server (`b5_player::service`), on mimalloc:
//! it measured lower peak memory than the system allocator with many games at once.
//! `MIMALLOC_*` environment settings (such as `MIMALLOC_PURGE_DELAY`) reach it from the server's
//! environment unchanged.

#![forbid(unsafe_code)]

#[global_allocator]
static ALLOCATOR: mimalloc::MiMalloc = mimalloc::MiMalloc;

fn main() -> std::io::Result<()> {
    b5_player::service::run()
}
