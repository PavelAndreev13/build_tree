#pragma once

#include <cstdint>
#include <memory>
#include <string>

#include "counted.hpp"

namespace ui {

class Canvas;
struct Theme;
enum class Layer : std::uint8_t;

/// Anything that can be drawn.
struct Drawable {
    virtual ~Drawable() = default;
    virtual void draw(Canvas& canvas) const = 0;
};

/**
 * A rectangular area of the screen.
 *
 * Owns its children.
 */
class [[nodiscard]] Widget final : public Drawable,
                                   private virtual detail::Counted<Widget> {
public:
    using Ptr = std::unique_ptr<Widget>;
    enum class State : std::uint8_t { Hidden, Visible = 2 };

    struct Size {
        int width, height;  ///< in pixels
        bool empty() const { return width == 0 || height == 0; }
    };

    explicit Widget(std::string title);
    Widget(const Widget&) = delete;
    Widget& operator=(const Widget&) = delete;
    ~Widget() override;

    void draw(Canvas& canvas) const override;
    static int count();

    /// Title shown in the caption bar.
    [[nodiscard]] const std::string& title() const { return title_; }
    explicit operator bool() const { return visible_; }

    friend class Layout;
    friend void swap(Widget& a, Widget& b) noexcept;

protected:
    struct Impl;
    static constexpr int kMaxDepth = 16;
    std::unique_ptr<Impl> impl_;

private:
    std::string title_ = "untitled";
    Size size_{640, 480};
    unsigned visible_ : 1;

    union {
        int tag_;
        void* user_data_;
    };
    struct { int x, y; } origin_;
};

}  // namespace ui
