import express from "express";
import bodyParser from "body-parser";
import pg from "pg";
import methodOverride from "method-override";


const app=express();
const port=3000;

const db=new pg.Client({
    user:"postgres",
    host:"localhost",
    database:"Book notes",
    password:"postgres",
    port:"5432"
});

db.connect();

app.use(bodyParser.urlencoded({extended:true}));
app.use(express.static("public"));
app.use(methodOverride("_method"));

/*async function averageRating() {
    const rating=await db.query("SELECT AVG(rating) FROM book_reviews JOIN books on books.book_id=book_reviews.book_id WHERE title=$1;",[title]);
    return rating;
}*/

async function averageRatingFor(title) {
  const result = await db.query(
    "SELECT AVG(rating) AS avg_rating " +
    "FROM book_reviews JOIN books ON books.book_id = book_reviews.book_id " +
    "WHERE title = $1;",
    [title]
  );
  return result.rows[0]?.avg_rating || 0;
}
   
app.get("/", async (req, res) => {
  try {
    const sort = req.query.sort || "Title";
    const search = (req.query.q || "").trim();

    // base ORDER BY for sort
    let orderClause = "ORDER BY title ASC";
    if (sort === "Rating") {
      orderClause =
        "ORDER BY (SELECT COALESCE(AVG(rating),0) FROM book_reviews br WHERE br.book_id = books.book_id) DESC";
    } else if (sort === "Recency") {
      orderClause =
        "ORDER BY (SELECT MAX(review_date) FROM book_reviews br WHERE br.book_id = books.book_id) DESC NULLS LAST";
    }

    // extra priority: exact title match first if q provided
    let whereClause = "";
    const params = [];

    if (search) {
      whereClause = "WHERE title ILIKE $" + (params.length + 1);
      params.push(search);
      // prepend a CASE to push exact matches to top
      orderClause =
        "ORDER BY (CASE WHEN title ILIKE $" +
        (params.length + 1) +
        " THEN 0 ELSE 1 END), " +
        orderClause.replace("ORDER BY", "");
      params.push(search); // same value used twice
    }

    const sql = `
      SELECT * FROM books
      ${whereClause}
      ${orderClause};
    `;

    const booksResult = await db.query(sql, params);
    const books = booksResult.rows;

    const avgMap = {};
    for (const b of books) {
      const avgRes = await db.query(
        "SELECT ROUND(AVG(rating)::numeric, 2) AS avg_rating FROM book_reviews WHERE book_id = $1",
        [b.book_id]
      );
      avgMap[b.book_id] = avgRes.rows[0].avg_rating;
    }

    res.render("index.ejs", {
      books,
      average_rating_map: avgMap,
      currentSort: sort,
      currentQuery: search,
    });
  } catch (err) {
    console.error(err);
    res.status(500).send("Server error");
  }
});

app.get("/new", (req, res) => {
  res.render("new.ejs");
}); 

app.get("/books/:book_id/review", async (req, res) => {
  const bookId = req.params.book_id;

  // get the book (for title)
  const bookResult = await db.query(
    "SELECT * FROM books WHERE book_id = $1",
    [bookId]
  );
  const book = bookResult.rows[0];

  // get reviews for this book
  const reviewsResult = await db.query(
    "SELECT * FROM book_reviews WHERE book_id = $1 ORDER BY review_date DESC",
    [bookId]
  );
  const reviews = reviewsResult.rows;

  res.render("review.ejs", { book, reviews });
}); 
 
app.get("/newReview/:book_id", (req, res) => {
  res.render("newReview.ejs", { bookId: req.params.book_id, review: null });
});

app.get("/edit/:review_id", async (req, res) => {
  const reviewId = req.params.review_id;
  const result = await db.query(
    "SELECT * FROM book_reviews WHERE review_id = $1",
    [reviewId]
  ); 

  if (result.rowCount === 0) return res.status(404).send("Review not found");
  const review = result.rows[0];
  res.render("newReview.ejs", { bookId: review.book_id, review });
});


/*app.get("/",async(req,res)=>{
    if(req.body.sort==="Title"){
        books=await db.query("SELECT * FROM books ORDER BY title ASC");
        title=books.title;
        res.render("index.ejs",{books:books,average_rating:averageRating()})
    }
    books=await db.query("SELECT * FROM books");
    title=books.title;
    res.render("index.ejs",{books:books,average_rating:averageRating()});
})
*/
app.post("/new",async(req,res)=>{
    const title=req.body.bookName;
    const author=req.body.author;
    const cover=req.body.coverId;
    await db.query("INSERT INTO books (title,author,cover_id) VALUES ($1,$2,$3)",[title,author,cover]);
    res.redirect("/");
})

app.post('/newReview/:book_id', async(req, res) => {
    const bookId = req.params.book_id;
    const rating=req.body.rating;
    const text=req.body.content;
    await db.query("INSERT INTO book_reviews (book_id,rating,review_text) VALUES ($1,$2,$3)",[bookId,rating,text]);
    res.redirect(`/books/${bookId}/review`);
});


app.patch("/review/:review_id", async (req, res) => {
  const reviewId = req.params.review_id;
  const { rating, content } = req.body;

  try {
    const result = await db.query(
      "UPDATE book_reviews SET rating = $1, review_text = $2 WHERE review_id = $3 RETURNING *;",
      [rating, content, reviewId]
    );

    if (result.rowCount === 0) {
      return res.status(404).send("Review not found");
    }

    const updated = result.rows[0];
    res.redirect(`/books/${updated.book_id}/review`);
  } catch (error) {
    console.error("Update error:", error);
    res.status(500).send("Server error during update");
  }
});


app.delete('/delete/:book_id', async (req, res) => {
    try {
        const bookId = req.params.book_id;
        const deleteQuery = 'DELETE FROM books WHERE book_id = $1';
        const result = await db.query(deleteQuery, [bookId]);
        
        if (result.rowCount === 0) {
            return res.status(404).send("Book not found");
        }
        res.redirect("/");
        
    } catch (error) {
        console.error('Delete error:', error);
        res.status(500).json({ 
            success: false, 
            message: 'Server error during deletion',
            error: error.message 
        });
    }
});


app.delete("/review/:review_id", async (req, res) => {
  const reviewId = req.params.review_id;

  try {
    const result = await db.query(
      "DELETE FROM book_reviews WHERE review_id = $1 RETURNING book_id;",
      [reviewId]
    ); 

    if (result.rowCount === 0) {
      return res.status(404).send("Review not found");
    }

    const bookId = result.rows[0].book_id;
    return res.redirect(`/books/${bookId}/review`);
  } catch (err) {
    console.error(err);
    return res.status(500).send("Server error while deleting review");
  }
});


app.listen(port,()=>{
    console.log(`listening on port ${port}`);
});