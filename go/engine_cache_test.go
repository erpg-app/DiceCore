package dicecore

import (
	"errors"
	"reflect"
	"strconv"
	"sync"
	"testing"
)

// A notation error is remembered per input and limits, handed out as a copy,
// and forgotten by ClearCache; cache statistics keep their meaning.
func TestEngineCachesNotationErrors(t *testing.T) {
	engine, err := CreateDiceEngine()
	if err != nil {
		t.Fatal(err)
	}
	const invalid = "4d6kh3+2d8!+(5"
	_, first := engine.Compile(invalid)
	var firstErr *DiceRollError
	if !errors.As(first, &firstErr) {
		t.Fatalf("invalid notation compiled: %v", first)
	}
	_, second := engine.Compile(invalid)
	var secondErr *DiceRollError
	if !errors.As(second, &secondErr) || secondErr == firstErr || !reflect.DeepEqual(secondErr, firstErr) {
		t.Fatalf("cached error %#v differs from %#v", secondErr, firstErr)
	}
	secondErr.Message = "changed"
	if secondErr.Details != nil {
		secondErr.Details["changed"] = true
	}
	_, third := engine.Compile(invalid)
	if !reflect.DeepEqual(third, first) {
		t.Fatalf("a caller's change reached the cache: %#v", third)
	}
	if size := engine.errorCache.Stats().Entries; size != 1 {
		t.Fatalf("error cache holds %d entries", size)
	}
	// Other limits are another key: the error is computed for them.
	if _, err := engine.Compile(invalid, CompileOptions{Limits: DiceLimitOverrides{"maxInputLength": 100}}); err == nil {
		t.Fatal("invalid notation compiled under other limits")
	}
	engine.ClearCache()
	if size := engine.errorCache.Stats().Entries; size != 0 {
		t.Fatalf("ClearCache kept %d errors", size)
	}

	// Statistics: a first compile misses both caches, a repeat hits once.
	if _, err := engine.Compile("1d20+3"); err != nil {
		t.Fatal(err)
	}
	if _, err := engine.Compile("1d20+3"); err != nil {
		t.Fatal(err)
	}
	if stats := engine.GetCacheStats(); stats.Hits != 1 || stats.Misses != 2 || stats.InputEntries != 1 || stats.ProgramEntries != 1 {
		t.Fatalf("stats %+v", stats)
	}
}

func TestEngineWithoutCacheStillReportsErrors(t *testing.T) {
	engine, err := CreateDiceEngine(DiceEngineOptions{Cache: false})
	if err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if _, err := engine.Compile("1d6+("); err == nil {
			t.Fatal("invalid notation compiled")
		}
		if _, err := engine.Compile("2d6"); err != nil {
			t.Fatal(err)
		}
	}
	if size := engine.errorCache.Stats().Entries; size != 0 {
		t.Fatalf("disabled cache kept %d errors", size)
	}
}

// Concurrent compiles (run with -race) agree, and the caches stay bounded.
func TestEngineCompilesConcurrently(t *testing.T) {
	engine, err := CreateDiceEngine(DiceEngineOptions{Cache: DiceCacheOptions{"maxInputEntries": 8, "maxProgramEntries": 8}})
	if err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	for worker := range 8 {
		wg.Go(func() {
			for i := range 64 {
				input := "2d6+" + strconv.Itoa((i+worker)%16)
				plan, err := engine.Compile(input)
				if err != nil || plan.Input != input {
					t.Errorf("%s: %v %v", input, plan, err)
					return
				}
				if _, err := engine.Compile(input + "+("); err == nil {
					t.Errorf("%s: invalid notation compiled", input)
					return
				}
			}
		})
	}
	wg.Wait()
	if stats := engine.GetCacheStats(); stats.InputEntries > 8 || stats.ProgramEntries > 8 || engine.errorCache.Stats().Entries > 8 {
		t.Fatalf("caches outgrew their bounds: %+v, %d errors", stats, engine.errorCache.Stats().Entries)
	}
}

// A remembered failure must count in GetCacheStats exactly like compiling the
// input again (the TypeScript engine has no error cache): a failure that left
// no program behind costs the same lookups on every call.
func TestEngineCachedFailuresKeepCacheStats(t *testing.T) {
	for _, input := range []string{"4d6kh3+2d8!+(5", "", "2d", "d0", "1d6r<7", "10000d10000", "{1d6,2d8", "1d20+abc"} {
		engine, err := CreateDiceEngine()
		if err != nil {
			t.Fatal(err)
		}
		before := engine.GetCacheStats()
		if _, err := engine.Compile(input); err == nil {
			continue
		}
		first := engine.GetCacheStats()
		if first.ProgramEntries != before.ProgramEntries {
			continue // a bind failure stores its program; the next call hits it
		}
		for call := 2; call <= 4; call++ {
			previous := engine.GetCacheStats()
			if _, err := engine.Compile(input); err == nil {
				t.Fatalf("%q compiled on call %d", input, call)
			}
			now := engine.GetCacheStats()
			if now.Hits-previous.Hits != first.Hits-before.Hits || now.Misses-previous.Misses != first.Misses-before.Misses {
				t.Fatalf("%q call %d changed stats by %+v, the first call by %+v", input, call,
					DiceCacheStats{Hits: now.Hits - previous.Hits, Misses: now.Misses - previous.Misses},
					DiceCacheStats{Hits: first.Hits - before.Hits, Misses: first.Misses - before.Misses})
			}
		}
	}
}

// A cached bind failure whose program was evicted takes the full path again,
// which compiles and stores the program as the uncached engine would; other
// errors than *DiceRollError are never cached.
func TestEngineFailureCacheEdges(t *testing.T) {
	engine, err := CreateDiceEngine()
	if err != nil {
		t.Fatal(err)
	}
	engine.mu.Lock()
	evicted := engine.replayFailureLookupsLocked(cachedFailure{stage: failureBind, programKey: "missing"})
	compiled := engine.replayFailureLookupsLocked(cachedFailure{stage: failureCompile, programKey: "missing"})
	engine.mu.Unlock()
	if evicted {
		t.Fatal("a bind failure without its program was replayed from the cache")
	}
	if !compiled {
		t.Fatal("a compile failure must be replayed from the cache")
	}
	plain := errors.New("not a notation error")
	key := engineLimitsKey("1d6", engine.limits)
	if got := engine.rememberFailure(key, failurePrepare, "", plain); got != plain {
		t.Fatalf("plain error changed: %v", got)
	}
	if size := engine.errorCache.Stats().Entries; size != 0 {
		t.Fatalf("plain error cached: %d entries", size)
	}
}
