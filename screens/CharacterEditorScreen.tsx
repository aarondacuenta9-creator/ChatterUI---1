import AntDesign from '@react-native-vector-icons/ant-design/static'
import { count, eq } from 'drizzle-orm'
import * as DocumentPicker from 'expo-document-picker'
import { ImageBackground } from 'expo-image'
import { Redirect, useNavigation, useRouter, usePreventRemove } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useShallow } from 'zustand/react/shallow'

import IconButton from '@components/buttons/IconButton'
import ThemedButton from '@components/buttons/ThemedButton'
import ListEditorSheet from '@components/input/ListEditorSheet'
import ThemedTextInput from '@components/input/ThemedTextInput'
import Alert from '@components/views/Alert'
import Avatar from '@components/views/Avatar'
import AvatarViewer from '@components/views/AvatarViewer'
import ContextMenu from '@components/views/ContextMenu'
import HeaderButton from '@components/views/HeaderButton'
import HeaderTitle from '@components/views/HeaderTitle'
import { db } from '@db/db'
import { characterTags, tags } from '@db/schema'
import { useLiveQueryAsync } from '@lib/hooks/liveQuery'
import { useDebounceTokenizer } from '@lib/hooks/Tokenizer'
import { CharacterCard, Characters } from '@lib/state/characters'
import { Chats } from '@lib/state/chat'
import { useAvatarViewerStore } from '@lib/state/components/AvatarViewer'
import { Logger } from '@lib/state/Logger'
import { Theme } from '@lib/theme/ThemeManager'

const profileKeys = ['Género', 'Edad', 'Apariencia', 'Personalidad', 'Gustos', 'Trasfondo']

const genders = [
    ['Masculino', '♂\uFE0E', '#007BAF'],
    ['Femenino', '♀\uFE0E', '#C00018'],
    ['No binario', '⌀', '#4CAF00'],
]

const parseProfile = (text: string) => {
    const result: Record<string, string> = {}
    let key = 'Personalidad'
    for (const line of text ? text.split('\n') : []) {
        const found = profileKeys.find((k) => line.startsWith(k + ':'))
        if (found) key = found
        const value = found ? line.slice(found.length + 1).replace(/^ /, '') : line
        result[key] = key in result ? result[key] + '\n' + value : value
    }
    return result
}

const CharacterEditorScreen = () => {
    const { t } = useTranslation()
    const styles = useStyles()
    const { color, spacing } = Theme.useTheme()
    const navigation = useNavigation()
    const router = useRouter()
    const { data } = useLiveQueryAsync(
        db
            .select({
                tag: tags.tag,
                id: tags.id,
                tagCount: count(characterTags.tag_id),
            })
            .from(tags)
            .leftJoin(characterTags, eq(characterTags.tag_id, tags.id))
            .groupBy(tags.id),
        { key: ['tag-counts'], watch: [{ table: 'tags' }, { table: 'character_tags' }] }
    )
    const { selectedCard, characterId, characterName, clearCharacterSelection } =
        Characters.useCharacterState(
            useShallow((state) => ({
                characterId: state.id,
                selectedCard: state.card,
                characterName: state.card?.name,
                clearCharacterSelection: state.unloadCard,
            }))
        )

    const [cardDraft, setCardDraft] = useState<CharacterCard | undefined>(selectedCard)
    const descriptionTokens = useDebounceTokenizer(cardDraft?.description ?? '', 300)
    const { chatId, resetId } = Chats.useChat()
    const backgroundImage = selectedCard?.background_image
    const setShowViewer = useAvatarViewerStore((state) => state.setShow)
    const [isDirty, setIsDirty] = useState(false)
    const [alternateGreetingIndex, setAlternateGreetingIndex] = useState(0)

    const previousSavedCard = useRef(selectedCard)
    useEffect(() => {
        // A dirty-flag change alone must not reset the draft before DB notifications arrive.
        if (previousSavedCard.current === selectedCard) return
        previousSavedCard.current = selectedCard
        setCardDraft((current) =>
            isDirty && current?.id === selectedCard?.id ? current : selectedCard
        )
    }, [selectedCard, isDirty])

    const updateCardDraft = (card: CharacterCard) => {
        if (!isDirty) setIsDirty(true)
        setCardDraft(card)
    }

    const [step, setStep] = useState(0)
    const profile = parseProfile(cardDraft?.personality ?? '')
    const setProfile = (key: string, text: string) => {
        if (!cardDraft) return
        const next = { ...profile, [key]: text }
        const personality = profileKeys
            .filter((k) => next[k])
            .map((k) => `${k}: ${next[k]}`)
            .join('\n')
        updateCardDraft({ ...cardDraft, personality })
    }
    const field = (label: string, key: string, lines: number, placeholder?: string) => (
        <ThemedTextInput
            label={label}
            placeholder={placeholder}
            multiline
            numberOfLines={lines}
            viewStyle={styles.input}
            value={profile[key] ?? ''}
            onChangeText={(text) => setProfile(key, text)}
        />
    )

    const handleSaveCharacterCard = async () => {
        if (!cardDraft || !characterId) return
        const saved = await Characters.db.update.card(characterId, cardDraft)
        if (!saved || Characters.useCharacterState.getState().id !== characterId) return
        setCardDraft(saved)
        setIsDirty(false)
        Logger.infoToast(t('character.editor.messages.saved'))
    }

    usePreventRemove(isDirty, ({ data }) => {
        if (!characterId) return
        Alert.alert({
            title: t('character.editor.dialogs.unsavedChanges.title'),
            description: t('character.editor.dialogs.unsavedChanges.description'),
            buttons: [
                { label: t('common.actions.cancel') },
                {
                    label: t('common.actions.save'),
                    onPress: async () => {
                        await handleSaveCharacterCard()
                        navigation.dispatch(data.action)
                    },
                },
                {
                    label: t('character.editor.dialogs.unsavedChanges.discard'),
                    onPress: () => {
                        navigation.dispatch(data.action)
                    },
                    type: 'warning',
                },
            ],
        })
    })

    const handleExportCard = () => {
        try {
            if (!characterId) return
            Characters.actions
                .exportCard(characterId)
                .catch((e) => {
                    Logger.errorToast(t('character.editor.errors.exportFailed'))
                    Logger.error(e)
                })
                .then(() => {
                    Logger.infoToast(t('character.editor.messages.exported'))
                })
        } catch (e) {
            Logger.errorToast(t('character.editor.errors.export'), e)
        }
    }

    const handleDeleteCard = () => {
        Alert.alert({
            title: t('character.editor.dialogs.deleteCharacter.title'),
            description: t('character.editor.dialogs.deleteCharacter.description', {
                name: characterName,
            }),
            buttons: [
                { label: t('common.actions.cancel') },
                {
                    label: t('character.editor.dialogs.deleteCharacter.confirm'),
                    onPress: async () => {
                        await Characters.actions.deleteCard(characterId ?? -1)
                        clearCharacterSelection()
                        resetId()
                        setIsDirty(false)
                        Logger.info(t('character.editor.messages.deleted', { name: characterName }))
                    },
                    type: 'warning',
                },
            ],
        })
    }

    useEffect(() => {
        return () => {
            if (!chatId) clearCharacterSelection()
        }
    }, [chatId, clearCharacterSelection])

    const handleDeleteImage = () => {
        Alert.alert({
            title: t('character.editor.dialogs.deleteImage.title'),
            description: t('character.editor.dialogs.deleteImage.description'),
            buttons: [
                { label: t('common.actions.cancel') },
                {
                    label: t('character.editor.dialogs.deleteImage.confirm'),
                    onPress: async () => {
                        if (selectedCard) {
                            try {
                                await Characters.actions.deleteCardImage(selectedCard.id)
                            } catch (error) {
                                Logger.errorToast(t('common.errors.couldNotGetData'), error)
                            }
                        }
                    },
                    type: 'warning',
                },
            ],
        })
    }

    const handleImportImage = () => {
        DocumentPicker.getDocumentAsync({
            copyToCacheDirectory: true,
            type: 'image/*',
        })
            .then(async (result: DocumentPicker.DocumentPickerResult) => {
                if (result.canceled || !characterId) return
                await Characters.actions.updateCardImage(characterId, result.assets[0].uri)
            })
            .catch((error) => Logger.errorToast(t('common.errors.couldNotGetData'), error))
    }

    const handleAddAlternateGreeting = async () => {
        if (!characterId || !cardDraft) return
        const greetingId = await Characters.db.create.alternateGreeting(characterId)

        // optimistically update editor state

        const greetings = [
            ...(cardDraft?.alternate_greetings ?? []),
            { id: greetingId, greeting: '', character_id: characterId },
        ]
        updateCardDraft({ ...cardDraft, alternate_greetings: greetings })
        if (cardDraft.alternate_greetings.length !== 0) {
            setAlternateGreetingIndex(alternateGreetingIndex + 1)
        }
    }

    const deleteAlternateGreeting = async () => {
        const greetingId = cardDraft?.alternate_greetings[alternateGreetingIndex].id
        if (!greetingId || !characterId) {
            return
        }
        await Characters.db.delete.alternateGreeting(greetingId)
        const greetings = [...(cardDraft?.alternate_greetings ?? [])].filter(
            (item) => item.id !== greetingId
        )
        setAlternateGreetingIndex(0)
        updateCardDraft({ ...cardDraft, alternate_greetings: greetings })
    }

    const handleConfirmDeleteAlternateGreeting = async () => {
        Alert.alert({
            title: t('character.editor.dialogs.deleteAlternateMessage.title'),
            description: t('character.editor.dialogs.deleteAlternateMessage.description'),
            buttons: [
                { label: t('common.actions.cancel') },
                {
                    label: t('character.editor.dialogs.deleteAlternateMessage.confirm'),
                    onPress: async () => {
                        await deleteAlternateGreeting()
                    },
                    type: 'warning',
                },
            ],
        })
    }

    const headerRight = () => (
        <ContextMenu placement="bottom">
            <ContextMenu.Trigger icon="setting" />
            <ContextMenu.Body>
                <ContextMenu.Button
                    label={t('common.actions.export')}
                    icon="upload"
                    onPress={() => {
                        handleExportCard()
                    }}
                />
                <ContextMenu.Button
                    label={t('character.editor.actions.manageLinks')}
                    icon="link"
                    onPress={() => {
                        router.push('/characterLinks')
                    }}
                />
                <ContextMenu.Button
                    label={t('common.actions.delete')}
                    icon="delete"
                    onPress={() => {
                        handleDeleteCard()
                    }}
                    variant="warning"
                />
            </ContextMenu.Body>
        </ContextMenu>
    )

    if (!characterId) return <Redirect href=".." />
    return (
        <SafeAreaView style={{ flex: 1 }} edges={['bottom']}>
            <HeaderButton headerRight={headerRight} />
            <ImageBackground
                cachePolicy="none"
                style={styles.mainContainer}
                source={{
                    uri: backgroundImage ? Characters.getCardImageUri(backgroundImage) : '',
                }}>
                <HeaderTitle title={t('character.editor.title')} />
                <AvatarViewer editorButton={false} />

                {cardDraft && (
                    <KeyboardAwareScrollView
                        key={step}
                        bottomOffset={16}
                        showsVerticalScrollIndicator={false}
                        keyboardShouldPersistTaps="always"
                        contentContainerStyle={{ flexGrow: 1, rowGap: 8, paddingBottom: 24 }}>
                        {step === 0 ? (
                            <>
                                <View style={[styles.input, styles.row]}>
                                    <TouchableOpacity onPress={() => setShowViewer(true)}>
                                        <Avatar
                                            targetImage={Characters.getCardImageUri(
                                                selectedCard?.image_id ?? -1
                                            )}
                                            style={styles.portrait}
                                        />
                                    </TouchableOpacity>
                                    <View style={{ flex: 1, rowGap: 8, justifyContent: 'center' }}>
                                        <ThemedButton variant="secondary" iconName="upload" label="Subir imagen de perfil" onPress={handleImportImage} />
                                        <ThemedButton variant="secondary" iconName="picture" label="Subir fondo" onPress={() => Characters.actions.importCardBackground(characterId)} />
                                        <Text style={{ color: color.text._500, textAlign: 'center' }}>El fondo solo se ve en el chat</Text>
                                        {!!backgroundImage && (
                                            <ThemedButton variant="secondary" iconName="delete" label="Quitar fondo" onPress={() => Characters.actions.deleteCardBackground(characterId)} />
                                        )}
                                    </View>
                                </View>
                                <View style={[styles.input, styles.row, { alignItems: 'flex-end' }]}>
                                    <View style={{ flex: 1 }}>
                                        <ThemedTextInput
                                            label={`Nombre ${cardDraft.name?.length ?? 0}/100`}
                                            maxLength={Math.max(100, cardDraft.name?.length ?? 0)}
                                            value={cardDraft.name}
                                            onChangeText={(name) => updateCardDraft({ ...cardDraft, name })}
                                        />
                                    </View>
                                    {genders.map(([value, symbol, tint]) => {
                                        const selected = profile['Género'] === value
                                        return (
                                            <TouchableOpacity key={value} style={{ alignItems: 'center', width: 52 }} onPress={() => setProfile('Género', value)}>
                                                <Text numberOfLines={1} adjustsFontSizeToFit style={{ color: color.text._100, fontSize: 10 }}>{value}</Text>
                                                <View style={[styles.gender, { borderColor: selected ? tint : color.neutral._400, backgroundColor: selected ? tint + '55' : color.neutral._100 }]}>
                                                    <Text style={{ color: tint, fontSize: 28 }}>{symbol}</Text>
                                                </View>
                                            </TouchableOpacity>
                                        )
                                    })}
                                </View>
                                <ThemedTextInput
                                    label={`Descripción ${cardDraft.description?.length ?? 0}/500`}
                                    maxLength={Math.max(500, cardDraft.description?.length ?? 0)}
                                    multiline
                                    numberOfLines={4}
                                    viewStyle={styles.input}
                                    value={cardDraft.description}
                                    onChangeText={(description) => updateCardDraft({ ...cardDraft, description })}
                                />
                                <ThemedTextInput
                                    label={`Saludo ${cardDraft.first_mes?.length ?? 0}/5000`}
                                    maxLength={Math.max(5000, cardDraft.first_mes?.length ?? 0)}
                                    multiline
                                    numberOfLines={12}
                                    viewStyle={styles.input}
                                    value={cardDraft.first_mes}
                                    onChangeText={(first_mes) => updateCardDraft({ ...cardDraft, first_mes })}
                                />
                                <View style={styles.navRow}>
                                    <ThemedButton variant="secondary" label="Salir" onPress={() => router.back()} />
                                    <ThemedButton label="Siguiente" onPress={() => setStep(1)} />
                                </View>
                            </>
                        ) : (
                            <>
                                <ListEditorSheet
                            title={t('character.editor.fields.tags')}
                            placeholder={t('character.editor.fields.tagsPlaceholder')}
                            viewStyle={styles.input}
                            commitMode="confirm"
                            keyExtractor={(tag) => tag}
                            labelExtractor={(tag) => tag}
                            createItem={(text) => {
                                const tag = text.trim()
                                if (!tag) throw new Error(t('listEditor.emptyValueError'))
                                return tag
                            }}
                            suggestions={data.map((item) => item.tag)}
                            value={cardDraft?.tags.map((item) => item.tag.tag) ?? []}
                            onChangeValue={(value) => {
                                const newTags = value
                                    .filter((v) => !cardDraft.tags.some((a) => a.tag.tag === v))
                                    .map((a) => {
                                        const existing = data.filter((item) => item.tag === a)?.[0]
                                        if (existing) {
                                            return { tag_id: existing.id, tag: existing }
                                        }
                                        return { tag_id: -1, tag: { tag: a, id: -1 } }
                                    })
                                updateCardDraft({
                                    ...cardDraft,
                                    tags: [
                                        ...cardDraft.tags.filter((v) =>
                                            value.some((a) => a === v.tag.tag)
                                        ),
                                        ...newTags,
                                    ],
                                })
                            }}
                        />
                                {field('Trasfondo (no se muestra en el chat)', 'Trasfondo', 10, 'La historia del personaje. Por ejemplo: fue criado en una familia rica y…')}
                                {field('Edad', 'Edad', 1)}
                                {field('Apariencia', 'Apariencia', 4)}
                                {field('Personalidad', 'Personalidad', 4)}
                                {field('Gustos', 'Gustos', 3)}
                                <View style={styles.navRow}>
                                    <ThemedButton variant="secondary" label="Volver" onPress={() => setStep(0)} />
                                    <ThemedButton label="Guardar" iconName="save" onPress={handleSaveCharacterCard} />
                                </View>
                            </>
                        )}
                    </KeyboardAwareScrollView>
                )}
            </ImageBackground>
        </SafeAreaView>
    )
}

const useStyles = () => {
    const { color, spacing, borderRadius } = Theme.useTheme()
    return StyleSheet.create({
        mainContainer: {
            flex: 1,
            paddingHorizontal: spacing.m,
            paddingTop: spacing.m,
            paddingBottom: spacing.s,
        },

        characterHeader: {
            alignContent: 'flex-start',
            borderRadius: borderRadius.xl,
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: color.neutral._100,
            paddingVertical: 12,
            paddingHorizontal: 12,
        },

        characterHeaderInfo: {
            marginLeft: spacing.xl2,
            rowGap: 12,
            flex: 1,
        },

        input: {
            backgroundColor: color.neutral._100,
            paddingVertical: 12,
            paddingHorizontal: 12,
            borderRadius: 8,
        },

        buttonContainer: {
            justifyContent: 'flex-start',
            flexDirection: 'row',
            columnGap: 4,
        },

        row: { flexDirection: 'row', columnGap: 8, borderRadius: 8 },
        portrait: { width: 130, height: 130, borderRadius: borderRadius.xl },
        gender: { width: 50, height: 50, borderWidth: 2, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
        navRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 'auto', paddingTop: 8 },

        avatar: {
            width: 80,
            height: 80,
            borderRadius: borderRadius.xl2,
            borderColor: color.primary._500,
            borderWidth: 2,
        },

        editHover: {
            position: 'absolute',
            left: '75%',
            top: '75%',
            padding: spacing.m,
            borderColor: color.text._700,
            borderWidth: 1,
            backgroundColor: color.primary._300,
            borderRadius: borderRadius.l,
        },
    })
}

export default CharacterEditorScreen
