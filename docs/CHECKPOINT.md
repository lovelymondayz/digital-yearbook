# Checkpoint — pre-adjustment rollback point

- Date: 2026-11-29 UTC
- Baseline deployed commit: `29b183a4b0af6e91f38a5e0fd4ba80caa655be48`
- Purpose: rollback point before the UI, auth, activity-log and export adjustments on thamrin.
- Rollback: `git reset --hard <this commit>` then push/redeploy, or revert subsequent commits in reverse order.
- Snapshot of the pre-cutover shared folder: `/root/option3-pre-2026-11-29-0257/`
