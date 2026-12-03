# CloudFormation workspace

Open `storage.template.yaml` or `queue.template.json`. For other templates, use a filename ending in `.template.yaml`, `.template.yml`, `.template.json`, `.cfn.yaml`, `.cfn.yml`, or `.cfn.json` to enable CloudFormation suggestions.

Press `Ctrl+Space` inside a resource type or its properties to get suggestions. Use the Problems panel to inspect diagnostics as you edit.

Open an integrated terminal and run these checks from the workspace directory.

```sh
cfn-lint storage.template.yaml queue.template.json
cfn-guard validate --rules storage.guard --data storage.template.yaml
```

Try adding an unknown property to `storage.template.yaml` to see a lint finding. Set `BlockPublicAcls` to `false` to see the sample policy flag the change.

Use **Download** in the Explorer context menu to keep a copy before stopping the container with `npm run ide:down` from the Ogentic checkout.
