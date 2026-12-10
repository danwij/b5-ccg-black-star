//! Repeated-call measurement (`repeat-probe` feature, off by default): which instrumented reads
//! run again with the same input on the same state, how long those repeats take, and whether a
//! repeat ever answers differently (the state version is then too coarse for a cache there).
//!
//! A state version is an engine identity (new for every engine and every copy) and the number of
//! commands that engine has applied; a reader over another state gets a version of its own. Reads
//! made while one command is being applied share a version, which the output check exposes.
//! Card lookups by ID are counted per call site, with repeats of one ID inside one instrumented call.

/// Wraps an instrumented body. With the feature off it is the body alone.
macro_rules! probed {
    ($name:literal, $at:expr, ($($input:expr),* $(,)?), $output:expr, $body:block) => {{
        #[cfg(feature = "repeat-probe")]
        {
            $crate::engine::repeat_probe::call(
                $name,
                $at,
                || $crate::engine::repeat_probe::hash_of(&($($input,)*)),
                || $body,
                $output,
            )
        }
        #[cfg(not(feature = "repeat-probe"))]
        {
            $body
        }
    }};
}
pub(crate) use probed;

#[cfg(feature = "repeat-probe")]
pub use recorder::*;

#[cfg(feature = "repeat-probe")]
mod recorder {
    use std::{
        cell::RefCell,
        collections::{HashMap, HashSet, hash_map::DefaultHasher},
        fmt::Write as _,
        hash::{Hash, Hasher},
        panic::Location,
        sync::{
            Mutex,
            atomic::{AtomicU64, Ordering},
        },
        time::Instant,
    };


    static NEXT_ID: AtomicU64 = AtomicU64::new(1);

    /// A fresh identity for an engine, reader or read scope.
    pub(crate) fn fresh_id() -> u64 {
        NEXT_ID.fetch_add(1, Ordering::Relaxed)
    }

    /// The engine's identity and applied-command count; a copy is a new engine.
    #[derive(Debug)]
    pub(crate) struct EngineProbe {
        identity: u64,
        pub(crate) applies: u64,
    }

    impl Default for EngineProbe {
        fn default() -> Self {
            Self { identity: fresh_id(), applies: 0 }
        }
    }

    impl Clone for EngineProbe {
        fn clone(&self) -> Self {
            Self::default()
        }
    }

    impl EngineProbe {
        pub(crate) fn version(&self) -> u64 {
            self.identity << 24 | self.applies
        }
    }

    /// Where a call ran: the state version and the read scope (0 outside one).
    #[derive(Debug, Clone, Copy)]
    pub(crate) struct Point {
        pub(crate) version: u64,
        pub(crate) scope: u64,
    }

    pub(crate) fn hash_of<T: Hash + ?Sized>(value: &T) -> u64 {
        let mut hasher = DefaultHasher::new();
        value.hash(&mut hasher);
        hasher.finish()
    }

    /// Any output, by its debug text.
    pub(crate) fn out_debug<T: std::fmt::Debug>(value: &T) -> u64 {
        hash_of(&format!("{value:?}"))
    }

    /// A rule-pack behavior by identity; a built one by its text.
    pub(crate) fn out_behavior(
        value: &crate::engine::error::EngineResult<Option<crate::engine::content::BehaviorCow>>,
    ) -> u64 {
        match value {
            Ok(Some(std::borrow::Cow::Borrowed(behavior))) => address(*behavior) as u64,
            other => out_debug(other),
        }
    }

    /// `def`'s result: a borrowed definition by identity; an owned copy by its text.
    pub(crate) fn out_def(value: Option<&crate::engine::definitions::Def<'_>>) -> u64 {
        match value.map(|definition| definition.as_borrowed().ok_or(definition)) {
            Some(Ok(definition)) => address(definition) as u64,
            other => out_debug(&other),
        }
    }

    /// Identity of a borrowed value, for inputs TypeScript keys by object.
    pub(crate) fn address<T: ?Sized>(value: &T) -> usize {
        std::ptr::from_ref(value).cast::<u8>() as usize
    }

    #[derive(Default)]
    struct Calls {
        calls: u64,
        inputs: HashSet<u64>,
        in_scope: u64,
        across_scopes: u64,
        mismatches: u64,
        /// Mismatches of repeats inside the first call's read scope.
        mismatches_in_scope: u64,
        total_ns: u128,
        own_ns: u128,
        wasted_ns: u128,
        /// Instrumented calls made directly inside these calls, and at any depth.
        children: u64,
        descendants: u64,
        /// Descendants of the repeat calls, whose bookkeeping `wasted_ns` includes.
        wasted_descendants: u64,
        /// Time of the calls made outside any other instrumented call.
        root_ns: u128,
        root_descendants: u64,
    }

    #[derive(Default)]
    struct Lookups {
        lookups: u64,
        repeats: u64,
    }

    #[derive(Default)]
    struct Probe {
        calls: HashMap<&'static str, Calls>,
        /// Function, input and version to the first output and scope.
        seen: HashMap<(&'static str, u64, u64), (u64, u64)>,
        dropped_seen: u64,
        /// Kind, call site and enclosing instrumented function.
        lookups: HashMap<(&'static str, String, &'static str), Lookups>,
        /// In-scope mismatches by function and enclosing instrumented caller.
        scope_mismatches: HashMap<(&'static str, &'static str), u64>,
    }

    static PROBE: Mutex<Option<Probe>> = Mutex::new(None);

    /// Bounds the seen table; past it, earlier first calls are forgotten (repeats then undercount).
    const SEEN_LIMIT: usize = 4_000_000;

    struct Frame {
        name: &'static str,
        children_ns: u128,
        children: u64,
        descendants: u64,
        ids: HashSet<(&'static str, u64)>,
    }

    thread_local! {
        static STACK: RefCell<Vec<Frame>> = const { RefCell::new(Vec::new()) };
    }

    fn with_probe(record: impl FnOnce(&mut Probe)) {
        if let Ok(mut probe) = PROBE.lock() {
            record(probe.get_or_insert_with(Probe::default));
        }
    }

    pub(crate) fn call<T>(
        name: &'static str,
        at: Point,
        input: impl FnOnce() -> u64,
        body: impl FnOnce() -> T,
        output: impl FnOnce(&T) -> u64,
    ) -> T {
        let input = input();
        let _ = STACK.try_with(|stack| {
            stack.borrow_mut().push(Frame { name, children_ns: 0, children: 0, descendants: 0, ids: HashSet::new() });
        });
        let started = Instant::now();
        let result = body();
        let elapsed = started.elapsed().as_nanos();
        let (children_ns, children, descendants, root, caller) = STACK
            .try_with(|stack| {
                let mut stack = stack.borrow_mut();
                let (children_ns, children, descendants) =
                    stack.pop().map_or((0, 0, 0), |frame| (frame.children_ns, frame.children, frame.descendants));
                let (root, caller) = match stack.last_mut() {
                    Some(parent) => {
                        parent.children_ns += elapsed;
                        parent.children += 1;
                        parent.descendants += 1 + descendants;
                        (false, parent.name)
                    }
                    None => (true, "(none)"),
                };
                (children_ns, children, descendants, root, caller)
            })
            .unwrap_or((0, 0, 0, true, "(none)"));
        let output = output(&result);
        with_probe(|probe| {
            let first = probe.seen.get(&(name, input, at.version)).copied();
            if first.is_none() {
                if probe.seen.len() >= SEEN_LIMIT {
                    probe.dropped_seen += 1;
                    probe.seen.clear();
                }
                probe.seen.insert((name, input, at.version), (output, at.scope));
            }
            let calls = probe.calls.entry(name).or_default();
            calls.calls += 1;
            calls.inputs.insert(input);
            calls.total_ns += elapsed;
            calls.own_ns += elapsed.saturating_sub(children_ns);
            calls.children += children;
            calls.descendants += descendants;
            if root {
                calls.root_ns += elapsed;
                calls.root_descendants += descendants;
            }
            let mut scope_mismatch = false;
            if let Some((first_output, first_scope)) = first {
                let in_scope = at.scope != 0 && first_scope == at.scope;
                if in_scope {
                    calls.in_scope += 1;
                } else {
                    calls.across_scopes += 1;
                }
                calls.wasted_ns += elapsed;
                calls.wasted_descendants += descendants;
                if first_output != output {
                    calls.mismatches += 1;
                    if in_scope {
                        calls.mismatches_in_scope += 1;
                        scope_mismatch = true;
                    }
                }
            }
            if scope_mismatch {
                *probe.scope_mismatches.entry((name, caller)).or_default() += 1;
            }
        });
        result
    }

    /// A lookup of `key` in `kind` from `site`, charged to the innermost instrumented call.
    pub(crate) fn lookup<K: Hash + ?Sized>(kind: &'static str, key: &K, site: &'static Location<'static>) {
        let key = hash_of(key);
        let (function, repeated) = STACK
            .try_with(|stack| {
                let mut stack = stack.borrow_mut();
                match stack.last_mut() {
                    Some(frame) => (frame.name, !frame.ids.insert((kind, key))),
                    None => ("(none)", false),
                }
            })
            .unwrap_or(("(none)", false));
        let site = format!("{}:{}", site.file(), site.line());
        with_probe(|probe| {
            let entry = probe.lookups.entry((kind, site, function)).or_default();
            entry.lookups += 1;
            entry.repeats += u64::from(repeated);
        });
    }

    /// The wall time of one empty instrumented call, bookkeeping included, in nanoseconds:
    /// what each nested instrumented call adds to the measured time of its callers.
    fn overhead_ns() -> u128 {
        const ROUNDS: u32 = 200_000;
        let started = Instant::now();
        for round in 0..ROUNDS {
            call("(empty)", Point { version: 0, scope: 0 }, || u64::from(round), || (), |()| 0);
        }
        let per_call = started.elapsed().as_nanos().checked_div(u128::from(ROUNDS)).unwrap_or(0);
        with_probe(|probe| {
            probe.calls.remove("(empty)");
            probe.seen.retain(|(name, _, _), _| *name != "(empty)");
        });
        per_call
    }

    /// Writes the raw counts as tab-separated rows (merged across runs by `repeat-probe/merge.py`).
    pub fn write_report(path: &std::path::Path) -> std::io::Result<()> {
        let overhead = overhead_ns();
        let mut out = String::new();
        let _ = writeln!(out, "# overhead_ns\t{overhead}");
        if let Ok(probe) = PROBE.lock()
            && let Some(probe) = probe.as_ref()
        {
            let _ = writeln!(out, "# dropped_seen\t{}", probe.dropped_seen);
            for (name, calls) in &probe.calls {
                let _ = writeln!(
                    out,
                    "call\t{name}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}",
                    calls.calls,
                    calls.inputs.len(),
                    calls.in_scope,
                    calls.across_scopes,
                    calls.mismatches,
                    calls.total_ns,
                    calls.own_ns,
                    calls.wasted_ns,
                    calls.children,
                    calls.descendants,
                    calls.wasted_descendants,
                    calls.root_ns,
                    calls.root_descendants,
                    calls.mismatches_in_scope,
                );
            }
            for ((name, caller), count) in &probe.scope_mismatches {
                let _ = writeln!(out, "scope_mismatch\t{name}\t{caller}\t{count}");
            }
            for ((kind, site, function), lookups) in &probe.lookups {
                let _ = writeln!(out, "lookup\t{kind}\t{site}\t{function}\t{}\t{}", lookups.lookups, lookups.repeats);
            }
        }
        std::fs::write(path, out)
    }
}
