// Used by subflows/wait-typed.yaml: a regex that matches exactly ${TYPED}.
output.typedRe = '(?s)' + String(TYPED).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
