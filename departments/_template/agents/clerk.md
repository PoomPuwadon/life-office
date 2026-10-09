---
id: clerk
name: Clerk
# script: no model calls. llm: uses a model you choose in the admin panel.
kind: script
# For an llm agent, the order of providers to try, e.g. [claude-local, anthropic-api].
providers: []
# What its model must be able to do: images, tools.
needs: []
# Shared tools (add_record, query_records, update_record, send_mail,
# read_memory, write_memory, get_setting, schedule) or this unit's tools.ts.
tools: []
---
Role prompt for an llm agent goes here. A script agent ignores it.
