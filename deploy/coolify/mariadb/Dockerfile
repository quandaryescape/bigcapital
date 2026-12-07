FROM mariadb:10.11
COPY --chmod=0644 my.cnf /etc/mysql/conf.d/bigcapital.cnf
# Sourced (not executed) by the image entrypoint on first start only.
COPY --chmod=0644 10-bigcapital-grants.sh /docker-entrypoint-initdb.d/10-bigcapital-grants.sh
