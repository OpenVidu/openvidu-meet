## MODIFIED Requirements

### Requirement: Rate limits count across the cluster
Every rate limit of Meet, those above and those in `authentication`, SHALL count the requests of a client address across all Meet replicas, so a client gets the same allowance whatever the number of replicas and whichever replica the load balancer picks. While a replica cannot reach Redis it SHALL keep enforcing every limit with its own count, without delaying or rejecting a request because of Redis, and SHALL count across the cluster again once Redis is reachable.

#### Scenario: Requests spread over two replicas
- **GIVEN** two Meet replicas behind a load balancer
- **WHEN** a browser sends 300 API requests to each replica within a minute
- **THEN** the requests beyond the 500th of that minute are answered `429`, whichever replica receives them

#### Scenario: Redis unreachable
- **GIVEN** a replica that has lost its Redis connection
- **WHEN** a browser sends 501 API requests to that replica within a minute
- **THEN** the first 500 are served without waiting for Redis and the 501st is answered `429`

#### Scenario: Redis back
- **GIVEN** two replicas whose Redis connection has just been restored
- **WHEN** a browser sends 300 API requests to each replica within a new minute
- **THEN** the requests beyond the 500th of that minute are answered `429` again, whichever replica receives them
