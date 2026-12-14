#!/bin/sh
set -e
mkdir -p out
javac --release 25 -d out src/ctx/*.java
