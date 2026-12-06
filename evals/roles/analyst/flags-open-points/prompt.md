---
tags: [role-eval]
max_turns: 60
timeout_seconds: 1200
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

Plan the web implementation of an automatic retry of a failed save, from a tech note and journeys that leave two things open: how long to wait, and what to send if the count changed meanwhile. (What the screen shows during the retry is settled by the design: nothing changes.)
