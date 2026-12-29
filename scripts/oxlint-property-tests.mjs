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

        // A local `fc` (a parameter or variable) can shadow the import, so resolve the name through scope.
        const isFastCheckImport = (identifier) => {
          let scope = context.sourceCode.getScope(identifier)

          while (scope) {
            const variable = scope.set.get(identifier.name)

            if (variable) {
              return variable.defs.some(
                (def) =>
                  def.type === 'ImportBinding' &&
                  def.parent.source.value === 'fast-check' &&
                  def.parent.importKind !== 'type',
              )
            }

            scope = scope.upper
          }

          return false
        }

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
              hasAssert ||= isFastCheckImport(callee.object)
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
