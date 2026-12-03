const { LanguageClient, TransportKind } = require("vscode-languageclient/node");
const { join } = require("node:path");
const { homedir } = require("node:os");

function activate(context) {
  const client = new LanguageClient("ogenticCloudFormation", "CloudFormation", {
    command: process.execPath,
    args: [require.resolve("@aws/cloudformation-languageserver/cfn-lsp-server-standalone.js"), "--stdio"],
    transport: TransportKind.stdio,
  }, {
    documentSelector: ["yaml", "json"].map((language) => ({
      scheme: "file",
      language,
      pattern: "**/*.{template,cfn}.{yaml,yml,json}",
    })),
    initializationOptions: {
      aws: {
        clientInfo: { extension: { name: context.extension.id, version: context.extension.packageJSON.version } },
        storageDir: join(homedir(), ".cache", "ogentic-cfn"),
        settings: {
          profile: { region: "us-east-1" },
          diagnostics: { cfnLint: { registrySchemas: ["/opt/cloudformation-schemas"] } },
        },
        telemetryEnabled: true,
      },
    },
  });
  context.subscriptions.push(client);
  return client.start();
}

exports.activate = activate;
