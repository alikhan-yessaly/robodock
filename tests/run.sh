#!/bin/sh
# Host tests: the C++ link test (with sanitizers), then the Python tests.
set -e
cd "$(dirname "$0")/.."
mkdir -p build
CXX="${CXX:-g++}"
SAN="-fsanitize=address,undefined"
[ "$(uname)" = "Darwin" ] && SAN=""        # Apple clang: keep it simple
for t in tests/*_test.cpp; do
  name=$(basename "$t" .cpp)
  $CXX -std=c++17 -Wall -Wextra -Werror -O1 $SAN -I firmware/shared/RobodockLink/src -I firmware/brain "$t" -o "build/$name"
  "build/$name"
done
command -v node >/dev/null && node tests/test_samba_js.mjs
python3 -m unittest discover -s tests -p 'test_*.py' -v
