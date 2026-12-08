package dicecore

import "testing"

func TestLeadingSignNormalization(t *testing.T) {
	for _, tc := range []struct{ input, want string }{
		{"-5+1d6", "-5+1d6"}, {"-1d4+5", "-1d4+5"}, {"-(1d6)", "-(1d6)"},
		{"+1d6", "1d6"}, {"--1d6", "1d6"}, {"---1d6", "-1d6"}, {"+-1d6", "-1d6"},
		{"-+1d6", "-1d6"}, {" - 2 + 1d6 ", "-2+1d6"}, {"2#-1d6", "2#-1d6"},
		{"(1+1)#-1d6", "2#-1d6"},
	} {
		t.Run(tc.input, func(t *testing.T) {
			got := NormalizeRPGDiceNotation(tc.input)
			if got != tc.want {
				t.Fatalf("got %q, want %q", got, tc.want)
			}
			if again := NormalizeRPGDiceNotation(got); again != got {
				t.Fatalf("not idempotent: %q -> %q", got, again)
			}
		})
	}
}

func TestLeadingSignTotals(t *testing.T) {
	for _, tc := range []struct {
		input string
		total float64
		rolls []float64
	}{
		{"-5+1d1", -4, nil}, {"-1d1+5", 4, nil}, {"-(1d1)", -1, nil},
		{"+1d1", 1, nil}, {"--1d1", 1, nil}, {"---1d1", -1, nil},
		{"-(2d1+3)", -5, nil}, {"2#-1d1", -2, []float64{-1, -1}},
		{"(3-1)#-1d1", -2, []float64{-1, -1}}, {"-2#1d6", -2, nil},
		{"-(1d1)#1d6", -1, nil},
	} {
		t.Run(tc.input, func(t *testing.T) {
			result, err := RollRPGDice(tc.input, RollOptions{Seed: "leading-sign"})
			if err != nil {
				t.Fatal(err)
			}
			if result.Total != tc.total {
				t.Fatalf("total %v, want %v", result.Total, tc.total)
			}
			if tc.rolls != nil {
				if len(result.Rolls) != len(tc.rolls) {
					t.Fatalf("got %d rolls, want %d", len(result.Rolls), len(tc.rolls))
				}
				for index, want := range tc.rolls {
					if result.Rolls[index].Total != want {
						t.Fatalf("roll %d total %v, want %v", index, result.Rolls[index].Total, want)
					}
				}
			}
		})
	}
}

func TestLeadingSignComputedCount(t *testing.T) {
	parsed := ParseNormalizedDiceInput("-1+3#-1d1")
	if parsed.Notation != "-1d1" || parsed.NormalizedNotation != "2#-1d1" || parsed.RollCount != 2 || !parsed.IsMultiRoll {
		t.Fatalf("computed count with negative operand: %+v", parsed)
	}
	for _, tc := range []struct{ input, notation string }{{"-2#1d6", "-2"}, {"-(1d1)#1d6", "-(1d1)"}} {
		parsed := ParseNormalizedDiceInput(tc.input)
		if parsed.Notation != tc.notation || parsed.Comment != "1d6" || parsed.IsMultiRoll {
			t.Fatalf("%q: %+v", tc.input, parsed)
		}
	}
	if _, ok := ResolveRollCountExpression("-(1d1)"); ok {
		t.Fatal("-(1d1) must not resolve as a roll count")
	}
}
