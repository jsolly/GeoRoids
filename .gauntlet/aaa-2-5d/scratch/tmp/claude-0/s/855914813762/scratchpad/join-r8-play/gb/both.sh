#!/bin/bash
cd "$(dirname "$0")"
node run.mjs gpu; node run.mjs gpu | grep -v PAGE
