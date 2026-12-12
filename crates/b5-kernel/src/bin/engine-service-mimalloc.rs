//! `engine-service` on mimalloc: a memory toggle. The Docker image ships both binaries, and
//! `B5_ENGINE_ALLOCATOR=mimalloc` picks this one (`tools/docker/start.sh`).

#![forbid(unsafe_code)]

#[global_allocator]
static ALLOCATOR: mimalloc::MiMalloc = mimalloc::MiMalloc;

fn main() -> std::io::Result<()> {
    b5_kernel::service::run()
}
