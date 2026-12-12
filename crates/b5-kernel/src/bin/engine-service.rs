//! The match engine as a service process for the Node server (`b5_kernel::service`), on the
//! system allocator.

#![forbid(unsafe_code)]

fn main() -> std::io::Result<()> {
    b5_kernel::service::run()
}
