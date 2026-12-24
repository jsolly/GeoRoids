cd "$(dirname "$0")"
for j in "$@"; do case $j in sweep) node sweep.mjs head,span,new 1440 900 600 3;; *) node run.mjs "$j";; esac; done
