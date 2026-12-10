module.exports = {
	...require('./blackmagic-atem'),
	...require('./panasonic-camera'),
	...require('./shure-mxcw'),
	...require('./automation-tcp-server'),
	...require('./cisco/cisco-camera'),
	...require('./cisco/cisco-mixer'),
	...require('./cisco/cisco-system'),
	...require('./cisco/cisco-discovery'),
	...require('./cisco/session-pool'),
	...require('./cisco/xapi-websocket')
};
