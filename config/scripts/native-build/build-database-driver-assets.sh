#!/usr/bin/env bash
set -euo pipefail

extension=''
if [[ "$DRIVER_PLATFORM" == win32 ]]; then
  extension='.exe'
fi

crate='native/database-connector'
output='release-assets'
mkdir -p "$output"

read -r -a drivers <<< "$DRIVER_NAMES"
for driver in "${drivers[@]}"; do
  cargo build --manifest-path "$crate/Cargo.toml" --locked --release \
    --no-default-features --features "$driver" --target "$RUST_TARGET" \
    --target-dir "$crate/target"
  install -m 755 "$crate/target/$RUST_TARGET/release/database-connector$extension" \
    "$output/orca-db-driver-v1-$driver-$DRIVER_PLATFORM-$DRIVER_ARCH$extension"
done
