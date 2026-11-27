## Fix: {plain_title}

**Rule:** {rule_id} {rule_name} | **Risk tier:** {tier} | **Agent:** {agent}

### Why

{problem_in_plain_words}
Evidence: {evidence_links}

### What changed

{file_list}
Preview: {preview_url}

### Test results

| Check                  | Before          | After              |
| ---------------------- | --------------- | ------------------ |
| Bot readable words     | {before_words}  | {after_words}      |
| Lighthouse performance | {before_perf}   | {after_perf}       |
| Schema errors          | {before_schema} | {after_schema}     |
| Visual diff            |                 | {visual_diff_link} |

### Undo

Revert this PR, or press Roll back in the dashboard: {rollback_link}
