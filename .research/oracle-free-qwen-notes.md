# Oracle Free + SKY Qwen notes

- Oracle Always Free official resources: https://docs.oracle.com/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm
  - Always Free resources are available for life of account in home region.
  - Current official page lists Ampere A1 at 1,500 OCPU-hours and 9,000 GB-hours/month, equivalent for Always Free tenancies to 2 OCPUs and 12 GB RAM.
  - 200 GB combined boot/block volume storage, five backups, and 10 TB/month outbound data.
  - Idle Always Free compute may be reclaimed when over a 7-day period CPU/network/memory utilization are each below 20% (memory applies to A1).
  - Capacity can be unavailable; Oracle documents 'out of host capacity' as a possible temporary condition.
- Oracle Free Tier FAQ: https://www.oracle.com/cloud/free/faq/
  - Always Free services are unlimited in duration; trial credits are US$300 for up to 30 days.
  - One free account per person; card verification required; accounts idle 30+ days may be suspended/terminated.
  - Always Free-only accounts do not include Oracle Support SLAs.
- Oracle overview: https://www.oracle.com/cloud/free/
- Ollama official Docker docs: https://docs.ollama.com/docker
  - CPU-only deployment uses ollama/ollama container with model volume and port 11434.
