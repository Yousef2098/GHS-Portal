# Security Specification & Payload-First TDD

## 1. Data Invariants
1. **Employee Isolation**: An employee may only create (via verified Google sign-in) and read their own `employees/{uid}` document and `time_logs/{logId}` documents where `employeeUid == request.auth.uid` (for verified Google accounts) or `authUid == request.auth.uid` (for active admin-provisioned non-Gmail staff accounts). An employee can never read, list, create, update, or delete another employee's profile or time logs.
2. **Time-In/Out Only for Employees**: Employees may only transition `time_logs/{logId}` from `status: 'clocked_in'` to `status: 'clocked_out'` while updating their own `employees/{uid}` document atomically in the same batch. Once `status == 'clocked_out'`, the log is terminally locked against employee edits or deletion (except shift `notes` if permitted).
3. **Immutable Ownership & Timestamps**: `uid` / `employeeUid`, `authUid` (for non-admin edits), and `createdAt` can never be mutated by employees after creation. `createdAt` and `updatedAt` must always equal `request.time`.
4. **No Self-Privilege Escalation**: Non-admin users and non-Gmail staff accounts cannot create, update, or delete documents in `admins/{uid}`, `office_settings/{settingId}`, `employee_invites/{inviteId}`, `staff_accounts/{username}`, `staff_login_lookup/{username}`, or `auth_links/{authUid}`, nor can they modify admin-managed metadata (`department`, `jobTitle`, `shiftStart`, `employeeCode`, `authUid`) on their own `employees/{uid}` profile after confirmation.
5. **Verified Identity for Admins & Google Logins**: Admin checks strictly require `request.auth.token.email_verified == true` AND an email in the explicit admin allowlist (`hiballesjho@gmail.com`, `cedintracare@gmail.com`, `escariojosef.20@gmail.com`, `escariojosef20@gmail.com`). No other accounts (Google or non-Gmail staff) can hold or gain admin privileges or read admin-only collections (`staff_accounts`, `password_reset_requests`, `employee_invites`).
6. **Non-PII Login Routing & Password Reset Gating**: `staff_login_lookup/{username}` only allows single-document `get` (never `list` for non-admins) and contains no PII, no password, and no credential hash. `password_reset_requests` allows unauthenticated `create` strictly when `status == 'pending'`, `resolvedBy == ''`, `adminNote == ''`, and `exists(/staff_login_lookup/$(incoming().username))`; reads/updates/deletes are strictly admin-only.
7. **Strict Schema Enforcement**: Every document create and update validates exact required/allowed key sets, field types, and bounded string lengths.

## 2. The "Dirty Dozen" Attack Payloads
1. **Identity Spoofing on Time Log Create**: Employee `uid_A` attempts to create `time_logs/log1` with `employeeUid: "uid_B"` and `authUid: "uid_A"`. -> `PERMISSION_DENIED` (blocked by `get(/employees/uid_B).data.authUid == request.auth.uid`).
2. **Shadow Field Injection**: Employee `uid_A` creates `time_logs/log1` with extra ghost field `isAdminApproved: true`. -> `PERMISSION_DENIED`.
3. **Privilege Escalation to Admins**: Employee `uid_A` or staff user attempts to write `/admins/uid_A`. -> `PERMISSION_DENIED`.
4. **Cross-Employee Log Scraping**: Employee `uid_A` runs `list` query on `time_logs` without filtering on their own `employeeUid` / `authUid` or tries `get` on `uid_B`'s log. -> `PERMISSION_DENIED`.
5. **Cross-Employee Profile Read (PII Leak)**: Employee `uid_A` attempts `get` on `/employees/uid_B` or `list` on `/employees`. -> `PERMISSION_DENIED`.
6. **Terminal State Tampering**: Employee `uid_A` attempts to update a `clocked_out` log (`pcTimeInDisplay`, `status`, or `durationMinutes`) to alter hours worked. -> `PERMISSION_DENIED`.
7. **Timestamp Forgery**: Employee `uid_A` sends a fake past `createdAt` or `updatedAt` instead of `request.time`. -> `PERMISSION_DENIED`.
8. **Path ID Poisoning**: Attacker attempts to create `/time_logs/invalid$id..` or a 500-character document ID. -> `PERMISSION_DENIED`.
9. **Resource Exhaustion (1MB String)**: Employee `uid_A` sends a 5,000-character `notes` or `department` string. -> `PERMISSION_DENIED`.
10. **Unverified Email Spoofing**: Unverified user (`email_verified: false`) claiming admin email `escariojosef20@gmail.com` attempts admin read/write. -> `PERMISSION_DENIED`.
11. **Password Reset Abuse / Enumeration**: Anonymous attacker tries `list` on `password_reset_requests` or `staff_login_lookup`, or creates a `password_reset_requests` doc with `status: 'resolved'` or for a non-existent username. -> `PERMISSION_DENIED`.
12. **Disabled Staff Access**: A staff account disabled by Admin (`auth_links/{authUid}.status == 'disabled'`) attempts to read/update `employees` or clock in/out. -> `PERMISSION_DENIED`.
