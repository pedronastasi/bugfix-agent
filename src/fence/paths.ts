// Places inside the box, shared by what runs in it and what starts it.
export const WORKSPACE = '/workspace';
export const HOME = '/home/agent';
/** Where Pi keeps its settings. */
export const PI_FOLDER = `${HOME}/.pi/agent`;
export const SOCKET_FOLDER = '/run/fence';
export const SOCKET = `${SOCKET_FOLDER}/gatekeeper.sock`;
export const RELAY_PORT = 8080;
/** Folders the box may write to. The two in `/dev` are memory that Docker gives each container. */
export const WRITABLE = [WORKSPACE, HOME, '/tmp', '/dev/shm', '/dev/mqueue'];
