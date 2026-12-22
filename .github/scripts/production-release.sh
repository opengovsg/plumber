#!/usr/bin/env bash
# Prints "<commit> <tag>" of the release production runs, or nothing if none deployed.
#
# A deploy run can fail after it submits the ECS deployment, so the run's result
# does not show what production runs. Check the ECS deploy step instead.
set -euo pipefail

: "${GH_REPO:?GH_REPO must be set, e.g. opengovsg/plumber}"

# IMPORTANT: matches the step name in deploy.yml.
deploy_step='Deploy Amazon ECS task definition to server'

runs="$(gh api "repos/${GH_REPO}/actions/workflows/deploy-production.yml/runs?event=release&status=completed&per_page=30" \
  --jq '.workflow_runs[] | "\(.id) \(.head_sha) \(.head_branch)"')"

while read -r id sha tag; do
  if [ -z "${id}" ]; then
    continue
  fi
  # filter=all counts an earlier attempt that deployed before a rerun failed.
  deployed="$(gh api "repos/${GH_REPO}/actions/runs/${id}/jobs?filter=all&per_page=100" |
    jq --arg step "${deploy_step}" '[.jobs[].steps[]? | select(.name == $step and .conclusion == "success")] | length')"
  if [ "${deployed}" != "0" ]; then
    echo "${sha} ${tag}"
    exit 0
  fi
done <<< "${runs}"
