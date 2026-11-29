package dicecore

import (
	"strconv"
	"sync/atomic"
	"testing"
)

// BenchmarkEngineCompileParallel compiles on one shared engine from every
// CPU, as the API's request goroutines do: "hit" repeats a cached formula,
// "miss" compiles distinct formulas (cache churn), "invalid" repeats a
// formula that never compiles (a sheet macro with a typo rolled again).
func BenchmarkEngineCompileParallel(b *testing.B) {
	for _, mode := range []string{"hit", "miss", "invalid"} {
		b.Run(mode, func(b *testing.B) {
			engine, err := CreateDiceEngine()
			if err != nil {
				b.Fatal(err)
			}
			var next atomic.Int64
			b.ReportAllocs()
			b.RunParallel(func(pb *testing.PB) {
				for pb.Next() {
					input := "4d6kh3+2d8!+5"
					switch mode {
					case "miss":
						input = "4d6kh3+2d8!+" + strconv.FormatInt(next.Add(1), 10)
					case "invalid":
						input = "4d6kh3+2d8!+(5"
					}
					_, err := engine.Compile(input)
					if (err != nil) != (mode == "invalid") {
						b.Fatal(err)
					}
				}
			})
		})
	}
}
