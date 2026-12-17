# Security

The card runs in your browser inside Home Assistant and calls only the Scheduler component's API with your
existing login. It stores no credentials and contacts no other server.

If you find a security problem, please use GitHub's **Report a vulnerability** option on the Security tab of
this repository instead of opening a public issue. Never post tokens or addresses in an issue.

Note that the `advanced: admin_only` option only hides controls in the card. Home Assistant itself decides who
may create schedules.
