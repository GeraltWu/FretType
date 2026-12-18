Based on maolan-asio 0.0.1 from crates.io (BSD-2-Clause). Cargo applies this local patch.

- Keep the driver's callback table in a stable allocation through disposeBuffers. The original stack table was invalid after stream setup.
- Use the exact preferred buffer size, including 96 frames, and report the negotiated frame count after fallback.
- Include sampleRate in AsioTimeInfo. Use four-byte packing for ASIO time structures per asio.h. Update fake clock and ABI tests.

Run cargo test -p maolan-asio --lib before replacing this patch, then repeat the Focusrite duplex test.
