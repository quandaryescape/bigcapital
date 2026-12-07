#!/bin/bash
# Bigcapital keeps one system database and creates one database per
# organization (bigcapital_tenant_<id>). Give the application user full rights
# on bigcapital_* databases only, instead of the whole server.
docker_process_sql --database=mysql <<-EOSQL
	GRANT ALL PRIVILEGES ON \`bigcapital\_%\`.* TO '${MARIADB_USER}'@'%';
	FLUSH PRIVILEGES;
EOSQL
