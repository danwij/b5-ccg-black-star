# Rust build cost per release setting (tools/measure/build-memory.sh). Not the served image.
FROM rust:1.97-slim-bookworm AS measure
WORKDIR /app
COPY crates/b5-kernel ./crates/b5-kernel
COPY crates/b5-player ./crates/b5-player
COPY packages ./packages
# Downloads are not part of the measured build.
RUN cargo fetch --locked --manifest-path crates/b5-player/Cargo.toml
COPY tools/measure/build-step.sh /build-step.sh
# Empty means cargo's default for the release profile.
ARG CODEGEN_UNITS=""
ARG STRIP=""
ARG OPT_LEVEL=""
ARG JOBS=""
ARG BINS=""
RUN sh /build-step.sh engine-service
RUN sh /build-step.sh selfplay

FROM scratch AS report
COPY --from=measure /report /

# Runs the measured selfplay binaries: the same base image, taken from the build cache (no pull).
FROM rust:1.97-slim-bookworm AS runner
