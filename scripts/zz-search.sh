# A search on a check branch: never fails, so that no issue is opened; the results are in soak/.
mkdir -p soak
T=packages/store-pglite/src
# WAYS: of the modes to play the same histories in, a seed each (new, old: of finding rows; main: its own kernel).
i=0
for way in ${WAYS:-new old}; do for seed in 27101 27102; do i=$((i + 1))
  N=20000 MINUTES=45 OLDROWS=$([ $way = old ] && echo 1 || true) SEED3=$seed OUT11=$PWD/soak/$way-$seed.txt pnpm exec vitest run --maxWorkers=1 $T/zz-lift11.prop.test.ts > soak/$way-$seed.out 2>&1 &
done; done
wait
for f in soak/*-*.txt; do echo "== $f"; sed -n '/^END/,$p' $f; done
exit 0
