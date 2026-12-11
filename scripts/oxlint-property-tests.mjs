export default {
  meta: { name: 'plumber' },
  rules: {
    'require-property-assert': {
      meta: {
        type: 'problem',
        schema: [],
        messages: {
          missingAssert:
            'Property test files must call fc.assert with fc imported from fast-check.',
        },
      },
      create(context) {
        let importsFastCheck = false
        let hasAssert = false

        return {
          ImportDeclaration(node) {
            if (
              node.source.value !== 'fast-check' ||
              node.importKind === 'type'
            ) {
              return
            }
            importsFastCheck ||= node.specifiers.some(
              (specifier) =>
                specifier.local.name === 'fc' &&
                (specifier.type === 'ImportDefaultSpecifier' ||
                  specifier.type === 'ImportNamespaceSpecifier'),
            )
          },
          CallExpression(node) {
            const callee = node.callee
            if (
              callee.type === 'MemberExpression' &&
              !callee.computed &&
              callee.object.type === 'Identifier' &&
              callee.object.name === 'fc' &&
              callee.property.type === 'Identifier' &&
              callee.property.name === 'assert'
            ) {
              hasAssert = true
            }
          },
          'Program:exit'(node) {
            if (!importsFastCheck || !hasAssert) {
              context.report({ node, messageId: 'missingAssert' })
            }
          },
        }
      },
    },
  },
}
