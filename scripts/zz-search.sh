# A search on a check branch: never fails, so that no issue is opened; the results are in soak/.
mkdir -p soak
S=${SOAK_SHARD%%/*}
T=packages/store-pglite/src
B=$((${GITHUB_RUN_NUMBER:-1} * 100 + ${S:-1} * 10))
for i in 1 2 3 4; do # the recorded history first
  N=20000 MINUTES=45 OLDROWS=$([ $i -gt 2 ] && echo 1 || true) SEED3=$((B + (i - 1) % 2 + 1)) OUT11=$PWD/soak/span-$i.txt pnpm exec vitest run --maxWorkers=1 $T/zz-lift11.prop.test.ts > soak/span-$i.out 2>&1 &
done
wait
for f in soak/span-*.txt; do echo "== $f"; sed -n '/^END/,$p' $f; done
for f in soak/span-*.out; do echo "== $f"; grep -o '@ROWS .*' $f | sed -E 's/"(e|r)_[A-Z0-9]+"/"ROW"/g' | sort | uniq -c | sort -rn | head -40; done
# The same histories by the new way (1, 2) and the former (3, 4) of finding rows.
for i in 1 2; do
  grep '^@OUT' soak/span-$i.txt | sort > soak/new-$i; grep '^@OUT' soak/span-$((i + 2)).txt | sort > soak/old-$i
  echo "== pair $i: new $(wc -l < soak/new-$i) old $(wc -l < soak/old-$i)"
  awk 'NR==FNR{k=$2; $1=$2=""; n[k]=$0; next} ($2 in n){k=$2; $1=$2=""; both++; c["new:" n[k] " || old:" $0]++} END{print "both", both; for (x in c) print c[x], x}' soak/new-$i soak/old-$i | sort -rn
done
exit 0
