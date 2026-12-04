## MODIFIED Requirements

### Requirement: Rate limits count across the cluster

Every rate limit of Meet on HTTP requests, those above and those in `authentication`, SHALL count the requests of a client address across all Meet replicas, so a client gets the same allowance whatever the number of replicas and whichever replica the load balancer picks. The limit of saved chat messages per sender (see `meeting-chat`) is not one of them: it counts per participant, on each replica by itself.

#### Scenario: Requests spread over two replicas

- **GIVEN** two Meet replicas behind a load balancer
- **WHEN** a browser sends 300 API requests to each replica within a minute
- **THEN** the requests beyond the 500th of that minute are answered `429`, whichever replica receives them
