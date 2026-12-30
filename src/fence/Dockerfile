# The two containers of specs/002. Built with this folder as its context.
FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS gatekeeper
COPY *.ts /fence/

# The full image, for the git and the compilers a project's tests may need.
FROM node:24-bookworm@sha256:94e2ee3f505eff24c7ce2b866a6df9285f9652c42c9beefd1070ec3effc13e1f AS box
# A new version may send what the lists in rules.ts refuse: run the fence's tests on it.
RUN npm install --global @earendil-works/pi-coding-agent@1.12.0
COPY *.ts /fence/
WORKDIR /workspace
