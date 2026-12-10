/-
Model of the native child context host in
`src/runs/shared/native-child-context.ts` (`nativeChildContextExtension`).

Mapping to the source:
* `State.gen`       ↔ `generation`
* `State.disposed`  ↔ `disposed` (and the unsubscribed query listener)
* `State.active`    ↔ `activeContext`
* `State.adapters`  ↔ one entry per `factory(pi)` call: `adapterGeneration`,
                      `started`, `context`; the adapter index stands for the
                      fresh `lifecycleId`.
* `Event.beginReload`     ↔ `beginReload()` (called by `childContextResourceLoader`
                            before every delegate `reload()`)
* `Event.unavailable`     ↔ `unavailable()` (required-extension lifecycle error)
* `Event.dispose`         ↔ `dispose()`
* `Event.factory`         ↔ `factory(pi)`
* `Event.sessionStart`    ↔ the adapter's `session_start` handler
* `Event.sessionShutdown` ↔ the adapter's `session_shutdown` handler
* `query`                 ↔ the host listener on `NATIVE_CHILD_CONTEXT_QUERY`
Session ids are abstracted to `Nat`.
-/
namespace NativeChildContext

structure Ctx where
  gen : Nat
  sessionId : Nat
  lifecycleId : Nat
deriving DecidableEq, Repr

structure Adapter where
  gen : Nat
  started : Bool
  ctx : Option Ctx
deriving DecidableEq, Repr

structure State where
  gen : Nat
  disposed : Bool
  active : Option Ctx
  adapters : Nat → Option Adapter
  nextAdapter : Nat

def State.init : State :=
  { gen := 0, disposed := false, active := none, adapters := fun _ => none, nextAdapter := 0 }

inductive Event where
  | beginReload
  | unavailable
  | dispose
  | factory
  | sessionStart (adapter : Nat) (sessionId : Nat)
  | sessionShutdown (adapter : Nat)

def upd (f : Nat → Option Adapter) (i : Nat) (v : Adapter) : Nat → Option Adapter :=
  fun j => if j = i then some v else f j

def step (s : State) : Event → State
  | .beginReload => { s with gen := s.gen + 1, active := none }
  | .unavailable => { s with active := none }
  | .dispose => { s with disposed := true, active := none }
  | .factory =>
    { s with adapters := upd s.adapters s.nextAdapter ⟨s.gen, false, none⟩,
             nextAdapter := s.nextAdapter + 1 }
  | .sessionStart a sid =>
    match s.adapters a with
    | none => s
    | some ad =>
      if s.disposed = true ∨ ad.gen ≠ s.gen then s
      else if ad.started = true then { s with active := none }
      else
        { s with active := some ⟨s.gen, sid, a⟩,
                 adapters := upd s.adapters a { ad with started := true, ctx := some ⟨s.gen, sid, a⟩ } }
  | .sessionShutdown a =>
    match s.adapters a with
    | none => s
    | some ad => if ad.gen = s.gen ∧ s.active = ad.ctx then { s with active := none } else s

inductive Response where
  | active (c : Ctx)
  | unavailable (gen : Nat)
deriving DecidableEq, Repr

/-- The host listener answers once while registered; `dispose` unregisters it. -/
def query (s : State) : Option Response :=
  if s.disposed = true then none
  else match s.active with
    | some c => some (.active c)
    | none => some (.unavailable s.gen)

inductive Reachable : State → Prop
  | init : Reachable State.init
  | step {s : State} (e : Event) : Reachable s → Reachable (step s e)

/-- Reachable-state invariant. -/
structure Inv (s : State) : Prop where
  active_current : ∀ c, s.active = some c → c.gen = s.gen ∧ s.disposed = false
  active_owned : ∀ c, s.active = some c →
    ∃ ad, s.adapters c.lifecycleId = some ad ∧ ad.started = true ∧ ad.ctx = some c
  adapter_gen_le : ∀ i ad, s.adapters i = some ad → ad.gen ≤ s.gen
  adapter_fresh : ∀ i, s.nextAdapter ≤ i → s.adapters i = none
  adapter_ctx : ∀ i ad c, s.adapters i = some ad → ad.ctx = some c →
    ad.started = true ∧ c.lifecycleId = i ∧ c.gen = ad.gen

theorem inv_init : Inv State.init where
  active_current := by intro c h; cases h
  active_owned := by intro c h; cases h
  adapter_gen_le := by intro i ad h; cases h
  adapter_fresh := by intro i _; rfl
  adapter_ctx := by intro i ad c h; cases h

theorem inv_step {s : State} (h : Inv s) (e : Event) : Inv (step s e) := by
  cases e with
  | beginReload =>
    refine ⟨?_, ?_, ?_, ?_, ?_⟩
    · intro c hc; cases hc
    · intro c hc; cases hc
    · intro i ad hi; have := h.adapter_gen_le i ad hi; simp [step]; omega
    · exact h.adapter_fresh
    · exact h.adapter_ctx
  | unavailable =>
    refine ⟨?_, ?_, ?_, ?_, ?_⟩
    · intro c hc; cases hc
    · intro c hc; cases hc
    · exact h.adapter_gen_le
    · exact h.adapter_fresh
    · exact h.adapter_ctx
  | dispose =>
    refine ⟨?_, ?_, ?_, ?_, ?_⟩
    · intro c hc; cases hc
    · intro c hc; cases hc
    · exact h.adapter_gen_le
    · exact h.adapter_fresh
    · exact h.adapter_ctx
  | factory =>
    refine ⟨?_, ?_, ?_, ?_, ?_⟩
    · exact h.active_current
    · intro c hc
      obtain ⟨ad, h1, h2, h3⟩ := h.active_owned c hc
      refine ⟨ad, ?_, h2, h3⟩
      have hne : c.lifecycleId ≠ s.nextAdapter := by
        intro heq
        have := h.adapter_fresh s.nextAdapter (Nat.le_refl _)
        rw [← heq] at this; rw [this] at h1; cases h1
      simp [step, upd, hne, h1]
    · intro i ad hi
      simp only [step, upd] at hi
      split at hi
      · cases hi; exact Nat.le_refl _
      · exact h.adapter_gen_le i ad hi
    · intro i hi
      simp only [step] at hi
      simp only [step, upd]
      have : i ≠ s.nextAdapter := by omega
      simp [this]; exact h.adapter_fresh i (by omega)
    · intro i ad c hi hc
      simp only [step, upd] at hi
      split at hi
      · cases hi; cases hc
      · exact h.adapter_ctx i ad c hi hc
  | sessionStart a sid =>
    simp only [step]
    cases ha : s.adapters a with
    | none => exact h
    | some ad =>
      simp only
      by_cases hg : s.disposed = true ∨ ad.gen ≠ s.gen
      · simp only [hg, if_true]; exact h
      · simp only [hg, if_false]
        have hd : s.disposed = false := by
          cases hdd : s.disposed
          · rfl
          · exact absurd (Or.inl hdd) hg
        have hgen : ad.gen = s.gen := by
          cases Nat.decEq ad.gen s.gen with
          | isTrue e => exact e
          | isFalse n => exact absurd (Or.inr n) hg
        by_cases hs : ad.started = true
        · simp only [hs, if_true]
          refine ⟨?_, ?_, h.adapter_gen_le, h.adapter_fresh, h.adapter_ctx⟩ <;>
            (intro c hc; simp at hc)
        · have hs' : ad.started = false := by simpa using hs
          simp only [hs', Bool.false_eq_true, ↓reduceIte]
          have hlt : a < s.nextAdapter := by
            cases Nat.lt_or_ge a s.nextAdapter with
            | inl l => exact l
            | inr g => have := h.adapter_fresh a g; rw [this] at ha; cases ha
          refine ⟨?_, ?_, ?_, ?_, ?_⟩
          · intro c hc; cases hc; exact ⟨rfl, hd⟩
          · intro c hc; cases hc
            refine ⟨{ ad with started := true, ctx := some ⟨s.gen, sid, a⟩ }, ?_, rfl, rfl⟩
            simp [upd]
          · intro i ad' hi
            by_cases hia : i = a
            · simp only [upd, hia, if_true, Option.some.injEq] at hi
              subst hi; exact Nat.le_of_eq hgen
            · simp only [upd, hia, if_false] at hi
              exact h.adapter_gen_le i ad' hi
          · intro i hi
            have hi' : s.nextAdapter ≤ i := hi
            simp only [upd]
            have : i ≠ a := by omega
            simp [this]; exact h.adapter_fresh i hi'
          · intro i ad' c hi hc
            by_cases hia : i = a
            · simp only [upd, hia, if_true, Option.some.injEq] at hi
              subst hi
              simp only [Option.some.injEq] at hc
              subst hc
              exact ⟨rfl, hia.symm, hgen.symm⟩
            · simp only [upd, hia, if_false] at hi
              exact h.adapter_ctx i ad' c hi hc
  | sessionShutdown a =>
    simp only [step]
    cases ha : s.adapters a with
    | none => exact h
    | some ad =>
      simp only
      split
      · refine ⟨?_, ?_, h.adapter_gen_le, h.adapter_fresh, h.adapter_ctx⟩ <;>
          (intro c hc; simp at hc)
      · exact h

theorem inv_reachable {s : State} (h : Reachable s) : Inv s := by
  induction h with
  | init => exact inv_init
  | step e _ ih => exact inv_step ih e

/-! ## Protocol theorems (EARS NCC-1 .. NCC-8 in ../SPEC.md) -/

/-- NCC-1: the host answers exactly once until final disposal; after it, no answer. -/
theorem query_answers_iff_not_disposed (s : State) :
    (query s).isSome = true ↔ s.disposed = false := by
  unfold query
  cases hd : s.disposed <;> simp
  cases s.active <;> simp

/-- NCC-2: an active answer always carries the current generation. -/
theorem active_answer_is_current {s : State} (h : Reachable s) {c : Ctx}
    (hq : query s = some (.active c)) : c.gen = s.gen := by
  have inv := inv_reachable h
  unfold query at hq
  cases hd : s.disposed <;> cases hact : s.active <;> simp [hd, hact] at hq
  subst hq; exact (inv.active_current _ hact).1

/-- NCC-3: right after a reload begins, a live host answers unavailable. -/
theorem reload_makes_unavailable (s : State) (hd : s.disposed = false) :
    query (step s .beginReload) = some (.unavailable (s.gen + 1)) := by
  simp [query, step, hd]

/-- NCC-4: a `session_start` on an adapter from an older generation changes nothing. -/
theorem stale_start_is_noop (s : State) (a sid : Nat) (ad : Adapter)
    (ha : s.adapters a = some ad) (hg : ad.gen ≠ s.gen) :
    step s (.sessionStart a sid) = s := by
  simp [step, ha, hg]

/-- NCC-4 (reachable form): after a reload, no adapter created before it can activate. -/
theorem old_adapter_cannot_activate {s : State} (h : Reachable s) (a sid : Nat) (ad : Adapter)
    (ha : s.adapters a = some ad) :
    step (step s .beginReload) (.sessionStart a sid) = step s .beginReload := by
  have hle := (inv_reachable h).adapter_gen_le a ad ha
  exact stale_start_is_noop _ a sid ad (by simp [step, ha]) (by simp [step]; omega)

/-- NCC-5: a second `session_start` on a started adapter denies (unavailable). -/
theorem second_start_denies (s : State) (a sid : Nat) (ad : Adapter)
    (ha : s.adapters a = some ad) (hs : ad.started = true) (hg : ad.gen = s.gen)
    (hd : s.disposed = false) :
    query (step s (.sessionStart a sid)) = some (.unavailable s.gen) := by
  simp [step, ha, hs, hg, hd, query]

/-- NCC-6: lifecycle errors (`unavailable`) make a live host answer unavailable. -/
theorem lifecycle_error_makes_unavailable (s : State) (hd : s.disposed = false) :
    query (step s .unavailable) = some (.unavailable s.gen) := by
  simp [query, step, hd]

/-- NCC-7: the generation never decreases. -/
theorem gen_monotone (s : State) (e : Event) : s.gen ≤ (step s e).gen := by
  cases e with
  | beginReload => simp [step]
  | unavailable => simp [step]
  | dispose => simp [step]
  | factory => simp [step]
  | sessionStart a sid =>
    simp only [step]
    cases s.adapters a with
    | none => exact Nat.le_refl _
    | some ad => simp only; split <;> (try split) <;> exact Nat.le_refl _
  | sessionShutdown a =>
    simp only [step]
    cases s.adapters a with
    | none => exact Nat.le_refl _
    | some ad => simp only; split <;> exact Nat.le_refl _

/-- NCC-8: disposal is absorbing: no event brings an answer back. -/
theorem disposed_absorbing (s : State) (hd : s.disposed = true) (e : Event) :
    (step s e).disposed = true ∧ query (step s e) = none := by
  have : (step s e).disposed = true := by
    cases e with
    | beginReload => simpa [step] using hd
    | unavailable => simpa [step] using hd
    | dispose => simp [step]
    | factory => simpa [step] using hd
    | sessionStart a sid =>
      simp only [step]
      cases s.adapters a with
      | none => exact hd
      | some ad => simp only; split <;> (try split) <;> simpa using hd
    | sessionShutdown a =>
      simp only [step]
      cases s.adapters a with
      | none => exact hd
      | some ad => simp only; split <;> simpa using hd
  exact ⟨this, by simp [query, this]⟩

/-- An adapter activates at most once: an active context is owned by a started adapter
whose recorded context is exactly the answer. -/
theorem active_owned_by_started_adapter {s : State} (h : Reachable s) {c : Ctx}
    (hq : query s = some (.active c)) :
    ∃ ad, s.adapters c.lifecycleId = some ad ∧ ad.started = true ∧ ad.ctx = some c := by
  have inv := inv_reachable h
  unfold query at hq
  cases hd : s.disposed <;> cases hact : s.active <;> simp [hd, hact] at hq
  subst hq; exact inv.active_owned _ hact

end NativeChildContext
