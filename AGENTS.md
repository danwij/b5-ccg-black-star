# Match evaluation profiling

- Run computer-player match evaluations with profiling enabled, including deck/card evaluations and timeout investigations. Keep CPU profiles, phase timings, memory samples, seeds, configuration and frozen-source provenance with the results.
- Do not disable profiling merely to speed up a batch. An explicitly requested profiling-overhead comparison may include separately labeled unprofiled runs.
- Run timing comparisons sequentially to avoid contention between evaluation batches. Preserve original results and use a fresh results directory for reruns.
- Report missing or partial profiles explicitly; a timed-out worker may retain only its last timing/resource checkpoint, not a finalized CPU profile.
