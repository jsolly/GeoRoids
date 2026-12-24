cd "$(dirname "$0")"
for j in "$@"; do case $j in sweep*) node sweep.mjs $(echo ${j#sweep:} | tr : ' ');; *) node run.mjs "$j";; esac; done
