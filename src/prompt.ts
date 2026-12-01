import readline from "node:readline";

const NON_TTY_ANSWER_TIMEOUT_MS = 30_000;

/** Read one line; undefined when stdin ends without an answer. */
function readAnswer(question: string): Promise<string | undefined> {
	if (process.stdin.isTTY !== true) {
		process.stderr.write("stdin is not a terminal: this question needs a person to answer it.\n");
	}
	const rl = readline.createInterface({
		input: process.stdin,
		output: process.stdout,
	});
	return new Promise((resolve) => {
		// An open stdin with no writer (e.g. a harness pipe) never ends; give up after a bounded wait.
		const timer =
			process.stdin.isTTY === true ? undefined : setTimeout(() => rl.close(), NON_TTY_ANSWER_TIMEOUT_MS);
		rl.once("close", () => {
			clearTimeout(timer);
			resolve(undefined);
		});
		rl.question(question, (answer) => {
			clearTimeout(timer);
			resolve(answer.trim());
			rl.close();
		});
	});
}

/** Prompt for a plain-text value on stdout/stdin. Empty when stdin ends without an answer. */
export async function promptText(question: string): Promise<string> {
	return (await readAnswer(question)) ?? "";
}

/** Prompt for a secret value with hidden input (raw mode). */
export async function promptPassword(question: string): Promise<string> {
	return new Promise((resolve) => {
		process.stdout.write(question);
		const isTTY = process.stdin.isTTY === true;
		if (isTTY) process.stdin.setRawMode(true);
		process.stdin.resume();
		process.stdin.setEncoding("utf8");
		let password = "";
		const handler = (data: string) => {
			if (data === "\r" || data === "\n" || data === "\u0004") {
				if (isTTY) process.stdin.setRawMode(false);
				process.stdin.pause();
				process.stdin.removeListener("data", handler);
				process.stdout.write("\n");
				resolve(password);
			} else if (data === "\u007f" || data === "\b") {
				password = password.slice(0, -1);
			} else if (data === "\u0003") {
				process.exitCode = 130;
				process.exit();
			} else {
				password += data;
			}
		};
		process.stdin.on("data", handler);
	});
}

/** Prompt for yes/no confirmation (defaults to No). Returns true if user types y/Y. */
export async function promptConfirm(question: string): Promise<boolean> {
	const answer = await readAnswer(`${question} [y/N] `);
	if (answer === undefined) {
		process.stderr.write("\nno answer (not a terminal): nothing was changed. This needs a person at a terminal — ask the user to run the command in their own terminal, outside this session.\n");
		return false;
	}
	return answer.toLowerCase() === "y";
}
